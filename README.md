# VaultPass - Chrome 密码管理器

类似 LastPass 的本地密码管理 Chrome 扩展，所有数据加密存储在浏览器本地。

## 功能

- **主密码保护** — AES-256-GCM 加密，PBKDF2（600,000 次迭代）派生密钥
- **密码保险库** — 添加、编辑、删除、搜索登录条目
- **自动填充** — 在登录页面检测密码框，点击锁图标一键填充
- **保存提示** — 提交登录表单时提示保存新凭据
- **密码生成器** — 可自定义长度和字符集
- **右键菜单** — 在输入框右键快速生成并复制密码
- **导出** — 解锁后可导出 JSON 备份

## 安装

1. 克隆或下载本项目到本地
2. 生成图标（如尚未生成）：
   ```bash
   python scripts/generate_icons.py
   ```
3. 打开 Chrome，访问 `chrome://extensions/`
4. 开启右上角「开发者模式」
5. 点击「加载已解压的扩展程序」，选择项目根目录 `chrome-password-manager`

## 使用

1. **首次使用**：点击扩展图标，设置主密码（至少 8 位）
2. **解锁**：每次打开浏览器后需输入主密码解锁（15 分钟无操作或 Service Worker 休眠后自动锁定）
3. **添加密码**：在 popup 中点击 `+` 手动添加，或在网站登录后点击顶部保存横幅
4. **自动填充**：访问已保存的网站，在密码框旁会出现紫色锁图标，点击即可填充
5. **设置页**：右键扩展图标 → 选项，可使用密码生成器和导出功能

## 项目结构

```
chrome-password-manager/
├── manifest.json          # 扩展配置 (Manifest V3)
├── icons/                 # 扩展图标
├── src/
│   ├── background/        # Service Worker
│   ├── content/           # 页面注入：自动填充 & 保存检测
│   ├── popup/             # 扩展弹窗 UI
│   ├── options/           # 设置页
│   └── shared/            # 加密 & 存储逻辑
└── scripts/
    └── generate_icons.py
```

## 安全说明

> **这是学习/个人用途的项目，不是生产级密码管理器。**

- 主密码仅存在于内存中，不会明文存储
- 所有凭据经 AES-256-GCM 加密后存入 `chrome.storage.local`
- 无云端同步、无账户系统 — 数据完全本地
- 请勿用于高安全场景；生产使用请选择 Bitwarden、1Password 等成熟方案

## 技术栈

- Chrome Extension Manifest V3
- Web Crypto API (PBKDF2 + AES-GCM)
- 原生 HTML / CSS / JavaScript（无构建步骤）

## 开发

修改代码后在 `chrome://extensions/` 点击刷新按钮即可重新加载。

## License

MIT
