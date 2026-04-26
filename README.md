# TG 群管理机器人

一个基于 Node.js + Telegraf 的 Telegram 群管理机器人，适合直接部署到自己的服务器或 Windows 主机。

## 联系方式

- 接受 Telegram 机器人相关定制开发
- 联系方式：Telegram [@yxxzsKf](https://t.me/yxxzsKf)

## 功能

- 管理员命令：警告、取消警告、查看警告
- 超限处罚：累计警告超过阈值自动踢出成员
- 群管命令：禁言、解除禁言、封禁、解封
- 置顶管理：置顶消息、取消置顶
- 安全管理：防链接、违禁词过滤，自动删消息并累计警告
- 入群管理：欢迎消息、按钮验证、验证超时自动移出
- 权限管理：群管理员、白名单管理员、超级管理员
- 辅助命令：查看群 ID / 用户 ID

## 环境要求

- Node.js 18 或更高版本
- 一个通过 [@BotFather](https://t.me/BotFather) 创建的 Telegram 机器人

## 安装

```bash
npm install
```

复制环境变量模板：

```bash
copy .env.example .env
```

然后编辑 `.env`：

```env
BOT_TOKEN=你的机器人Token
SUPERADMINS=123456789,987654321
WARN_THRESHOLD=3
VERIFY_TIMEOUT_MINUTES=5
```

配置说明：

- `SUPERADMINS` 超级管理员用户 ID，多个用英文逗号分隔
- `WARN_THRESHOLD` 默认警告阈值，超过这个值自动踢出
- `VERIFY_TIMEOUT_MINUTES` 新成员验证超时时间，单位分钟

## 启动

```bash
npm start
```

启动成功后，把机器人拉进群里，并授予管理员权限，否则禁言、删消息、封禁、置顶等功能无法正常使用。

## 命令列表

- `/help` 查看帮助
- `/id` 查看当前群 ID；回复成员消息时可查看用户 ID
- `/warn` 回复成员消息后使用，增加 1 次警告
- `/unwarn` 回复成员消息后使用，减少 1 次警告
- `/warnings` 回复成员消息后使用，查看警告次数
- `/mute 10m` 回复成员消息后使用，支持 `m`、`h`、`d`
- `/unmute` 回复成员消息后使用，解除禁言
- `/ban` 回复成员消息后使用，封禁成员
- `/unban 123456789` 按用户 ID 解封
- `/pin` 回复某条消息后使用，置顶该消息
- `/unpin` 取消当前群置顶
- `/antilink on` 开启防链接
- `/antilink off` 关闭防链接
- `/filter on` 开启违禁词过滤
- `/filter off` 关闭违禁词过滤
- `/banword add 赌博` 添加违禁词
- `/banword remove 赌博` 移除违禁词
- `/banword list` 查看违禁词列表
- `/welcome on` 开启欢迎消息
- `/welcome off` 关闭欢迎消息
- `/verify on` 开启入群验证
- `/verify off` 关闭入群验证
- `/verify timeout 5` 设置验证超时分钟数
- `/setwarn 3` 设置自动踢出阈值
- `/whitelist add` 回复成员消息后添加白名单管理员
- `/whitelist add 123456789` 按用户 ID 添加白名单管理员
- `/whitelist remove` 回复成员消息后移除白名单管理员
- `/whitelist remove 123456789` 按用户 ID 移除白名单管理员
- `/whitelist list` 查看白名单管理员

## 数据存储

机器人会在 `data/bot-data.json` 中保存每个群的配置、警告次数、白名单、违禁词列表和待验证成员信息，适合轻量场景。

## 注意事项

- Telegram Bot 不能主动读取历史消息，只能处理启动后收到的新消息
- 如果群里开启了严格权限，请确认机器人有删消息、限制成员、封禁成员、置顶消息等权限
- `/unban` 需要用户 ID，用户名不能直接用于解封
- 自动踢出采用“先封禁再立即解封”的方式实现，这样用户会被移出群，但仍可重新加入
- 新成员验证通过前会被限制发言，需要机器人具备限制成员权限
