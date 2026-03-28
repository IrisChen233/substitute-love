<p align="center">
  <img src="assets/cover.png" alt="替身恋人" width="720" />
</p>

<h1 align="center">替身恋人 — Substitute Love</h1>

<p align="center">
  <b>AI 驱动的 30 天校园恋爱模拟 Galgame</b><br/>
  <i>在扮演别人的 30 天里，找到真正的自己。</i>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-blue?logo=typescript&logoColor=white" />
  <img src="https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white" />
  <img src="https://img.shields.io/badge/AI%20Powered-LLM%20%2B%20TTS-orange" />
  <img src="https://img.shields.io/badge/语言-中文%20%7C%20English-green" />
</p>

---

## 故事背景

你是 **周承逸**，一个成绩平平的高中生。  
双胞胎哥哥 **周承远** 一周前突然离家出走，你被迫顶替他的身份，进入 S 市第一高中度过 30 天。

周承远是年级第一、众人仰慕的优等生——而你什么都不是。

在这 30 天里，你需要维持伪装、应付考试，还要面对三个与"周承远"有着千丝万缕联系的女孩：

| 角色 | 身份 | 关系 |
|------|------|------|
| **周念安** | 青梅竹马 | 从小一起长大，对承远有着最深的感情和记忆 |
| **林诗韵** | 学霸竞争者 | 年级第二，承远唯一的学术对手，冷傲表面下有不为人知的一面 |
| **沈朝露** | 新闻部记者 | 敏锐的观察者，似乎从一开始就对"你"的身份抱有怀疑 |

> 你说的每一句话、做的每一个选择，都会被她们记住。  
> 谎言终有穿帮的一天——在那之前，你能找到属于自己的答案吗？

## 核心特色

- **AI 自由对话** — 基于 LLM 的实时对话系统，NPC 拥有独立记忆、性格和情感状态，你可以说任何话
- **角色记忆系统** — 她们会记住你说过的话、做过的事，前后矛盾会引起怀疑
- **TTS 语音合成** — 支持 MiniMax / 火山引擎 / ElevenLabs / Google Cloud 多种语音引擎，角色拥有独特音色
- **多结局分支** — 3 条角色路线 × 多种结局（True End / Good End / Normal End / Bad End），还有隐藏结局
- **身份伪装机制** — 暴露风险、学业压力、自我认同三重数值博弈
- **CG 回忆相册** — 解锁 CG 和角色内心独白，窥见她们的真实想法
- **中英双语** — 完整支持中文和英文界面

## 快速开始

### 环境要求

- [Node.js](https://nodejs.org/) 18+

### 安装与运行

```bash
# 克隆仓库
git clone https://github.com/IrisChen233/substitute-love.git
cd substitute-love

# 安装依赖
npm install

# 启动开发服务器
npm run dev
```

Windows 用户也可以直接双击 `start.bat` 一键启动。

### 配置 AI 服务

游戏启动后，点击右上角 ⚙️ 进入设置：

**AI 对话（必需，用于角色对话生成）：**

| 提供商 | 说明 |
|--------|------|
| Google Gemini | 推荐，免费额度充足 |
| DeepSeek | 中文效果好 |
| 智谱 AI | 国内访问稳定 |
| OpenAI | GPT 系列 |

**TTS 语音（可选，为角色添加语音）：**

| 提供商 | 说明 |
|--------|------|
| MiniMax | 中文推荐，音色自然 |
| 火山引擎 | 国内备选 |
| ElevenLabs | 英文推荐 |
| Google Cloud | 通用 |

## 游戏攻略提示

- 每天分为 **早晨 / 午休 / 放学** 三个时段，早晨自动推进剧情，午休和放学可自由行动
- Day 5 有期中考试，学业值低于 60 会直接暴露身份（Game Over）
- 暴露风险达到 100 游戏结束——和朝露聊天要格外小心
- Day 21 起可以锁定攻略路线，专注一位角色的剧情
- 好感度 ≥ 20 可以邀请角色独处，触发更深入的对话
- 打开 **记忆相册** 可以查看角色的内心独白

## 技术栈

- **前端框架**: 纯 TypeScript + Vite
- **AI 对话**: 支持 Gemini / DeepSeek / 智谱 / OpenAI 等 LLM API
- **语音合成**: MiniMax / 火山引擎 / ElevenLabs / Google Cloud TTS
- **文本嵌入**: Xenova/Transformers (本地运行)
- **状态管理**: 自研游戏引擎，含存档系统、时间系统、NPC 记忆系统

## 项目结构

```
substitute-love/
├── assets/              # 游戏资源
│   ├── backgrounds/     # 场景背景
│   ├── characters/      # 角色立绘（多表情）
│   ├── cg/              # CG 图片
│   └── music/           # BGM
├── characters/          # 角色配置文件
├── story/               # 剧情脚本与事件
├── memories/            # 角色记忆数据
├── src/
│   ├── game/            # 核心游戏逻辑
│   ├── services/        # LLM / TTS / BGM / 嵌入服务
│   ├── systems/         # 存档 / 时间 / NPC / 行动系统
│   ├── i18n/            # 国际化
│   └── styles/          # 样式
└── index.html           # 入口
```

## License

MIT
