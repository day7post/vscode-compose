# vscode-compose

[English](./README.md)

零外部依赖的 CLI 与库，一次性解决 **VS Code 最古老的 3 个配置痛点**（合计 4,830+ 👍，悬而未决 9–10 年），兼容 VS Code、Cursor、Windsurf 与 VSCodium：

1. **配置继承 `extends`（`microsoft/vscode#15909`）**：支持多层相对路径与 `~/` 路径继承、菱形依赖去重与循环依赖检测。
2. **操作系统作用域（`microsoft/vscode#5595`）**：支持 `[windows]`、`[macos]`、`[linux]`、`[wsl]` 声明式作用域（WSL 先继承 `[linux]`）。
3. **不污染 Git 的本地覆盖（`microsoft/vscode#40233`）**：自动合并被 `.gitignore` 忽略的 `.vscode/settings.local.json` 与可选 `--profile` 到团队基础配置之上。

## 快速开始

```bash
node bin/vscode-compose.js init
vscode-compose build
npm test
```

## 开源协议

[MIT](LICENSE)

安全性：生成文件不能覆盖任何输入配置层（包括 `extends` 间接依赖）；内容不变时不重写。生成文件含个人覆盖项，提交前请检查。
