import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { clampText } from "./utils.ts";

export function buildRepoContext(repoPath?: string | null): string {
  if (!repoPath) {
    return "未提供仓库路径。";
  }

  try {
    if (!existsSync(repoPath) || !statSync(repoPath).isDirectory()) {
      return `仓库路径不可用：${repoPath}`;
    }

    const entries = readdirSync(repoPath, { withFileTypes: true })
      .slice(0, 20)
      .map((entry) => `${entry.isDirectory() ? "[dir]" : "[file]"} ${entry.name}`);

    const packageJsonPath = path.join(repoPath, "package.json");
    const readmePath = path.join(repoPath, "README.md");
    const snippets: string[] = [`仓库路径：${repoPath}`, `根目录条目：\n${entries.join("\n") || "(空)"}`];

    if (existsSync(packageJsonPath)) {
      snippets.push(
        `package.json 摘录：\n${clampText(readFileSync(packageJsonPath, "utf8"), 1600)}`,
      );
    }
    if (existsSync(readmePath)) {
      snippets.push(`README 摘录：\n${clampText(readFileSync(readmePath, "utf8"), 1600)}`);
    }

    return snippets.join("\n\n");
  } catch (error) {
    return `读取仓库上下文失败：${error instanceof Error ? error.message : String(error)}`;
  }
}
