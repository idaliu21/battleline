# 推送到 GitHub 的步骤

## 1. 在 GitHub 上创建新仓库

1. 登录 GitHub
2. 点击右上角的 "+" → "New repository"
3. 输入仓库名称（例如：`battleline-online`）
4. 选择 Public 或 Private
5. **不要**初始化 README、.gitignore 或 license（因为本地已有）
6. 点击 "Create repository"

## 2. 将本地仓库推送到 GitHub

复制 GitHub 创建仓库后显示的命令，或者使用以下命令（将 `YOUR_USERNAME` 和 `REPOSITORY_NAME` 替换为你的实际值）：

```bash
# 添加远程仓库
git remote add origin https://github.com/YOUR_USERNAME/REPOSITORY_NAME.git

# 或者使用 SSH（如果你配置了 SSH key）
# git remote add origin git@github.com:YOUR_USERNAME/REPOSITORY_NAME.git

# 推送到 GitHub
git branch -M main
git push -u origin main
```

## 3. 如果 GitHub 仓库名是 master 而不是 main

如果你的 GitHub 仓库默认分支是 `master`，使用：

```bash
git push -u origin master
```

## 4. 后续更新

以后每次修改代码后：

```bash
git add .
git commit -m "描述你的更改"
git push
```

## 注意事项

- `node_modules/` 已被 .gitignore 忽略，不会上传
- `package-lock.json` 会被提交（npm 推荐做法）
- 确保不要提交敏感信息（如 API keys、密码等）


