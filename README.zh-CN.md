<div align="center">

<img src="public/apple-touch-icon.png" width="84" alt="">

# GGArtifact

简体中文 · [English](README.md)

**先翻翻背包，再决定今天的树脂花在哪。**

[打开 GGArtifact](https://ggartifact.com) · [配圣遗物](https://ggartifact.com/artifact-filter/configure) · [比较队伍伤害](https://ggartifact.com/team-comp/analysis)

</div>

一只散件杯、一个替换下来的头，还有那朵差点被当成狗粮的花。GGArtifact 帮你看看《原神》里哪些圣遗物值得留，怎么分给常用角色更合适。

## 先试着换一件

1. 打开[角色页](https://ggartifact.com/account-data/characters)，用 UID 从 Enka 导入公开展示的角色。想把没人穿的圣遗物也算进去，就用 [GGScanner](https://ggartifact.com/download-scanner) 导出的 GOOD 文件。
2. 在[角色优先级](https://ggartifact.com/tier-list/characters)里把常用角色往前排，再去[配装设置](https://ggartifact.com/artifact-filter/configure)选好套装、主词条和副词条权重。
3. 到[队伍分析](https://ggartifact.com/team-comp/analysis)比较当前配装和优化后的方案。记得看看敌人、增益和元素反应的设置，是不是和你平时的打法一致。

## 今天想解决哪件事？

| 你的问题 | 可以试试 |
| --- | --- |
| 背包又满了，哪些该留？ | [圣遗物整理](https://ggartifact.com/account-data/triage)会给出保留、加锁和解锁建议。用扫描器应用前，请先核对清单。 |
| 定轨一个沙，还是给这个头用启圣之尘？ | 先看[配装评估](https://ggartifact.com/account-data/evaluation)里哪个部位最缺，再去[资源规划](https://ggartifact.com/account-data/resources)比较祝圣之霜和启圣之尘的用法。 |
| 下次刷本要留意哪些词条？ | 从配装生成[套装和部位筛选规则](https://ggartifact.com/artifact-filter/filters)，也可以用[自动调权](https://ggartifact.com/artifact-filter/weights)估算副词条对这支队伍的收益。 |
| 换武器还是补命座？ | 在[队伍分析](https://ggartifact.com/team-comp/analysis)里比较武器、精炼和命座的收益，把心仪的[配装方案](https://ggartifact.com/team-comp/loadouts)保存下来。 |

**只想查资料？** 不导入账号也能查[角色天赋](https://ggartifact.com/archive/characters)、[套装效果](https://ggartifact.com/archive/artifacts)和[成就](https://ggartifact.com/archive/achievements)。

**关于账号资料**　Enka 只能看到公开展示的角色和身上装备。米游社和 HoYoLAB 导入需要 Cookie，请勿在反馈中分享。资料主要保存在浏览器里，登录后可以为支持的内容开启云备份。

## 一起改进

[告诉我们你遇到了什么](https://github.com/Anyrainel/GenshinTools/issues)。说说你做了什么、原本期待什么、实际看到了什么。方便的话，请附上平台和版本。截图请遮住 UID 和昵称，别上传账号文件、Cookie、密钥或原始日志。

**想动手修一修？** 下面这段也可以直接交给编程助手。提交前，请自己看一遍改动。

> 先读 [AGENTS.md](AGENTS.md)，核对最新主分支、本地改动、相关 Issue 和已有 PR，保留进行中的工作。一个 PR 可以解决多个问题。请逐项说明谁会受影响、有什么依据、修好后有什么变化。无关的整理留到下次。
>
> 补一个小型回归测试或虚构示例。若本机无法复现，请说明判断依据，并在同一环境下对比修改前后的启动、相关操作和一项相邻的常用功能。写清测试环境、结果和没能验证的部分。
>
> 用模拟数据检查旧存档和导入文件，在中英文界面核对改动。运行 `npm run check`。把验证结果、剩余风险和可能重叠的工作写进 PR 草稿，交给人复核。发布由维护者负责。

<details>
<summary>在本机运行 · Node.js 24</summary>

~~~sh
npm ci
npm run dev
~~~

用 `npm run dev:worker` 启动本地 Worker。完整检查还需要 uv 和 Python 3.13。详见[资料更新说明](docs/game-data-refresh.md)。

</details>

---

玩家自制工具，与 HoYoverse 无隶属关系。
