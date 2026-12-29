import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import bili_audit as audit
import bili_session as auth
import bili_tracks as bili


class SubtitleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        cache = patch.object(bili, "CACHE", self.root)
        cache.start()
        self.addCleanup(cache.stop)
        self.rows = [{"from": 0, "to": 1.4, "content": "测试"}]

    def test_player_schema(self):
        # One subtitle, language field 3 and address field 5.
        self.assertEqual(bili.decode(bytes.fromhex("0a0b1a091a0561692d7a682a00")), [("ai-zh", "")])
        self.assertEqual(bili.decode(b"\x0a\x00"), [])
        with self.assertRaises(ValueError):
            bili.decode(b"")

    def test_login_requires_confirmation(self):
        from email.message import Message

        headers = Message()
        headers.add_header("Set-Cookie", "SESSDATA=example; Secure; HttpOnly; SameSite=None")
        reply = {"code": 0, "data": {"code": 86090}}
        with self.assertRaises(ValueError):
            auth.confirmed_session(reply, headers)
        reply["data"]["code"] = 0
        self.assertEqual(auth.confirmed_session(reply, headers), "example")
        reply["data"]["url"] = "https://passport.bilibili.com/ok?SESSDATA=other"
        self.assertEqual(auth.confirmed_session(reply, Message()), "other")

    def test_dpapi_roundtrip(self):
        with patch.object(auth, "location", return_value=self.root / "local"):
            auth.store("fake-session-123")
            self.assertNotIn(b"fake-session-123", auth.location().read_bytes())
            self.assertEqual(auth.load(), "fake-session-123")

    def test_reject_untrusted_destinations(self):
        for url in (
            "https://bad.test",
            "https://api.bilibili.com.bad.test/x/",
            "https://subtitle.bilibili.com",
        ):
            with self.assertRaises(ValueError):
                auth.request(url, session="dummy")
            with self.assertRaises(ValueError):
                bili.download(url)

    def test_empty_and_invalid_timings(self):
        for rows in (
            [],
            [{"from": 1, "to": 1, "content": "abc"}],
            [{"from": 0, "to": 1, "content": "  "}],
        ):
            with self.assertRaises(ValueError):
                bili.validate(rows)

    def test_direct_and_cache(self):
        with (
            patch.object(bili, "tracks", return_value=[("ai-zh", "a"), ("zh-CN", "b")]),
            patch.object(bili, "download", return_value=self.rows) as get,
        ):
            first = bili.captions("bv", 1, 2, "secret")
            self.assertEqual(first["track"], "zh-CN")
            self.assertEqual(first, bili.captions("bv", 1, 2))
            get.assert_called_once_with("b")
            self.assertNotIn("secret", bili.path("bv", 2).read_text(encoding="utf8"))

    def test_player_only_link_and_part(self):
        with (
            patch.object(
                bili, "tracks", side_effect=[[("ai-zh", "//subtitle.bilibili.com/placeholder")], []]
            ),
            patch.object(bili, "player", return_value=self.rows) as player,
        ):
            result = bili.captions("bv", 1, 2, "auth", part=3)
            self.assertEqual(result["method"], "player")
            player.assert_called_once_with("bv", 3, 2, "auth")

    def test_anonymous_no_credentials_and_resume(self):
        sample = {"mid": 1, "bvid": "BV1BbUVz6EHJ", "aid": 123, "created": 123, "title": "[x](y)"}
        info = {"owner": {"mid": 1}, "aid": 123, "pages": [{"duration": 2, "cid": 7}]}
        with (
            patch.object(audit, "CACHE", self.root),
            patch.object(audit, "authors", return_value=[(1, "样本")]),
            patch.object(audit, "recent", return_value=[sample]),
            patch.object(audit, "metadata", return_value=info),
            patch.object(
                audit, "captions", return_value={"body": self.rows, "track": "zh", "issues": []}
            ) as lookup,
            patch.object(audit, "load") as login,
            patch("time.sleep"),
            patch("sys.argv", ["bili_audit.py", "--anonymous", "--resume"]),
        ):
            audit.main()
            audit.main()
            lookup.assert_called_once_with(sample["bvid"], 123, 7, None, refresh=True)
            login.assert_not_called()
            report = (self.root / "anonymous.md").read_text(encoding="utf8")
            self.assertIn("100%", report)
            self.assertNotIn("[x](y)", report)

    def test_failure_is_not_cached(self):
        with (
            patch.object(bili, "tracks", side_effect=ValueError),
            patch.object(bili, "player", side_effect=OSError),
        ):
            result = bili.captions("bv", 1, 2)
            self.assertFalse(result["body"])
            self.assertEqual(len(result["issues"]), 3)
            self.assertFalse(bili.path("bv", 2).exists())


if __name__ == "__main__":
    unittest.main()
