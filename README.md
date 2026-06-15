# WhatsApp Translator

一个适用于 WhatsApp Web 的 Chrome/Edge 扩展，用于在聊天消息下方显示翻译，并把输入框草稿翻译成指定语言后供你确认再手动发送。

## 功能

- 自动翻译 WhatsApp Web 中收到/显示的消息，并在消息下方展示翻译结果。
- 支持多种目标语言，包括简体中文、繁体中文、英文、日文、韩文、法文、德文、西班牙文等。
- 输入框提供一个蓝色翻译按钮，可将当前草稿翻译成设置里的语言。
- 翻译输入框内容后不会自动发送，方便先检查结果，再点击 WhatsApp 原生发送按钮。
- 尽量过滤消息时间、引用消息预览，避免把非正文内容一起翻译。

## 安装

### 从 Releases 安装

1. 打开本仓库的 Releases 页面。
2. 下载 `whatsapp-translator-v1.0.0.zip`。
3. 解压 zip 文件到一个固定目录。
4. 打开 Chrome/Edge 的扩展管理页。
   - Chrome: `chrome://extensions/`
   - Edge: `edge://extensions/`
5. 开启“开发者模式”。
6. 点击“加载已解压的扩展程序”，选择解压后的目录。
7. 打开或刷新 `https://web.whatsapp.com/`。

### 从源码安装

直接克隆仓库后，在扩展管理页加载项目根目录即可。

```bash
git clone https://github.com/<your-name>/whatsapp-translator.git
```

## 使用

1. 点击浏览器工具栏中的扩展图标。
2. 开启“启用翻译”。
3. 如需自动翻译聊天消息，开启“自动翻译收到的消息”并选择“目标语言”。
4. 如需翻译输入框草稿，开启“显示输入框翻译按钮”，并选择“输入框翻译语言”。
5. 在 WhatsApp Web 输入内容后，点击输入框右侧蓝色语言按钮，例如 `EN`。
6. 检查翻译结果，确认无误后点击 WhatsApp 原生发送按钮。

快捷键：`Ctrl+Enter` 可翻译输入框内容，但不会自动发送。

## 隐私说明

扩展会把需要翻译的文本发送到 Google Translate 的公开接口 `https://translate.googleapis.com/translate_a/single`。首次安装默认关闭自动翻译和输入框翻译按钮，需要你在扩展设置中主动开启。

本扩展不保存聊天记录。扩展仅在本地缓存有限数量的翻译结果，用于减少重复请求。

## 注意事项

- WhatsApp Web 的页面结构可能变化，若翻译位置或引用消息过滤异常，需要更新选择器逻辑。
- Google Translate 接口在部分网络环境下可能不可用。
- 本项目未上架 Chrome Web Store，当前通过开发者模式加载。

## 开发检查

```bash
node --check background.js
node --check content.js
node --check popup/popup.js
```
