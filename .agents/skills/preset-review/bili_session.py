"""Local Bilibili web QR login. Never persist QR keys, callback URLs or refresh tokens."""

import json
import os
import time
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

API = "https://api.bilibili.com/x/"
PASSPORT = "https://passport.bilibili.com/x/passport-login/web/qrcode/"
HOME = "https://www.bilibili.com/"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(url, params=None, session=None, binary=False, referer=HOME):
    headers = {"User-Agent": UA, "Referer": referer}
    if session:
        if not url.startswith(API):
            raise ValueError("invalid credential destination")
        headers["Cookie"] = "SESSDATA=" + session
    if binary:
        headers["Accept"] = "application/octet-stream"
    if params:
        url += "?" + urlencode(params)
    with build_opener(NoRedirect()).open(Request(url, headers=headers), timeout=15) as res:
        body = res.read(8_388_609)
        if len(body) > 8_388_608:
            raise ValueError("oversize")
        return (body if binary else json.loads(body)), res.headers


def authenticated(session):
    return request(API + "web-interface/nav", session=session)[0]["data"]["isLogin"] is True


def location():
    return Path(os.environ["LOCALAPPDATA"]) / "GGArtifact" / "preset-review" / "bili.dpapi"


def load():
    import win32crypt

    return win32crypt.CryptUnprotectData(location().read_bytes(), None, None, None, 1)[1].decode()


def store(session):
    import win32crypt

    path = location()
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_bytes(win32crypt.CryptProtectData(session.encode(), "Bilibili", None, None, None, 1))
    temp.replace(path)


def confirmed_session(result, headers):
    if result.get("code") != 0 or result["data"]["code"] != 0:
        raise ValueError("login incomplete")
    for header in headers.get_all("Set-Cookie", []):
        jar = SimpleCookie(header.split(";", 1)[0])
        if "SESSDATA" in jar:
            return jar["SESSDATA"].value
    callback = urlsplit(result["data"]["url"])
    if callback.scheme != "https" or not (callback.hostname or "").endswith(".bilibili.com"):
        raise ValueError("invalid callback")
    return parse_qs(callback.query)["SESSDATA"][0]


def login():
    import tkinter as tk

    import qrcode

    root = tk.Tk()
    root.title("GGArtifact · B 站扫码登录")
    root.attributes("-topmost", True)
    status = tk.StringVar(value="正在获取二维码")
    tk.Label(root, textvariable=status, font=("Microsoft YaHei", 13), padx=22, pady=12).pack()
    image = tk.Label(root)
    image.pack()
    tk.Label(root, text="仅在本人电脑上确认登录 · 关闭取消", pady=10).pack()
    state = {"done": False}
    deadline = time.monotonic() + 600

    def poll():
        if time.monotonic() > deadline:
            root.destroy()
            return
        try:
            if "key" not in state:
                data = request(PASSPORT + "generate")[0]["data"]
                link = urlsplit(data["url"])
                if link.scheme != "https" or link.hostname not in {
                    "passport.bilibili.com",
                    "account.bilibili.com",
                }:
                    raise ValueError("unexpected host")
                qr = qrcode.QRCode(box_size=6)
                qr.add_data(data["url"])
                import io

                buf = io.BytesIO()
                qr.make_image().save(buf, format="PNG")
                image.photo = tk.PhotoImage(data=buf.getvalue())
                image.configure(image=image.photo)
                state["key"] = data["qrcode_key"]
                status.set("请用哔哩哔哩 App 扫码")
                print("QR ready", flush=True)
            else:
                result, headers = request(PASSPORT + "poll", {"qrcode_key": state["key"]})
                code = result["data"]["code"]
                if code == 0:
                    session = confirmed_session(result, headers)
                    if not authenticated(session):
                        raise ValueError("session rejected")
                    store(session)
                    state["done"] = True
                    print("Login verified", flush=True)
                    status.set("登录成功")
                    image.configure(image="")
                    root.after(1200, root.destroy)
                    return
                if code == 86038:
                    del state["key"]
                elif code == 86090:
                    status.set("已扫码，请在手机上确认")
                elif code != 86101:
                    raise ValueError("unknown state")
        except Exception as exc:  # noqa: BLE001 - never log QR callback parameters or cookies
            print("Login error", type(exc).__name__, flush=True)
            status.set("登录失败，请关闭后重试")
            image.configure(image="")
            root.after(3000, root.destroy)
            return
        root.after(2200, poll)

    root.after(50, poll)
    root.mainloop()
    return state["done"]


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["login", "forget", "status"])
    action = parser.parse_args().action
    if action == "forget":
        location().unlink(missing_ok=True)
    elif action == "login":
        raise SystemExit(0 if login() else 1)
    else:
        print("有效" if location().exists() and authenticated(load()) else "未登录或已过期")
