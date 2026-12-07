/**
 * generate-archive.js
 * 扫描本地 Markdown 文章，生成 data/archive.json 索引，供归档页前端读取。
 *
 * 用法：
 *   node generate-archive.js
 * 或配置到 package.json：
 *   "scripts": { "generate:archive": "node generate-archive.js" }
 *   然后 npm run generate:archive
 *
 * 说明：
 *   - 仅依赖 Node.js 内置的 fs / path，无需 npm install。
 *   - 日期优先取 Frontmatter 的 date，否则取文件名前缀 YYYY-MM-DD-。
 *   - 标题优先取 Frontmatter 的 title，否则取文件名前缀之后的部分。
 *   - 简述优先取 Frontmatter 的 desc / description / summary / excerpt，
 *     否则截取正文前 50 个字。
 *   - url 生成为 GitHub Raw 链接，指向仓库中的 Markdown 原文。
 */

"use strict";

const fs = require("fs");
const path = require("path");

// ========== 配置（按需修改） ==========
const CONFIG = {
    // Markdown 文章目录（相对本脚本所在目录，即仓库根）
    postsDir: "content/posts",

    // 输出的 JSON 路径（相对仓库根，需与前端 fetch 的地址一致）
    outputPath: "data/archive.json",

    // GitHub 仓库信息，用于生成 Raw 链接
    github: {
        user: "EOZT-YKDX",
        repo: "blog",
        branch: "main"
    },

    // 简述兜底：Frontmatter 无描述时，截取正文前多少个字符
    excerptLength: 50,

    // 是否保留 archive.json 中已有的 label / title / lead（不覆盖站点元信息）
    preserveMeta: true
};

// ========== 工具函数 ==========

/**
 * 解析 YAML Frontmatter（--- 包裹的键值对）。
 * 仅解析简单的 "key: value" 行，列表、嵌套结构会被忽略。
 * 返回 { data, body }：data 为键值对象，body 为去除 Frontmatter 后的正文。
 */
function parseFrontmatter(raw) {
    const text = String(raw).replace(/^\uFEFF/, ""); // 去掉可能的 BOM
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);

    if (!match) {
        return { data: {}, body: text };
    }

    const data = {};
    match[1].split(/\r?\n/).forEach(function (line) {
        const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (!kv) return;

        const key = kv[1].toLowerCase();
        let value = kv[2].trim();
        // 去掉首尾引号（单引号 / 双引号）
        value = value.replace(/^(['"])(.*)\1$/, "$2");
        data[key] = value;
    });

    return { data: data, body: text.slice(match[0].length) };
}

/**
 * 从文件名提取日期与标题。
 * 约定格式：2026-12-06-blog-title.md -> date "2026/12/06"、title "blog title"
 */
function parseFilename(file) {
    const base = path.basename(file, path.extname(file));
    const m = base.match(/^(\d{4})-(\d{1,2})-(\d{1,2})-(.+)$/);
    if (!m) return null;

    return {
        date: m[1] + "/" + m[2].padStart(2, "0") + "/" + m[3].padStart(2, "0"),
        title: m[4].replace(/[-_]+/g, " ").trim()
    };
}

/**
 * 统一日期为 YYYY/MM/DD。
 * 兼容：2026-12-05、2026/12/5、2026-12-05T08:00:00Z 等。
 */
function normalizeDate(value) {
    const m = String(value || "").match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (!m) return "";
    return m[1] + "/" + m[2].padStart(2, "0") + "/" + m[3].padStart(2, "0");
}

/**
 * 从正文提取摘要：去掉代码块 / 图片 / 链接与常见 Markdown 标记，截取前 N 字。
 */
function extractExcerpt(body, length) {
    const text = String(body)
        .replace(/```[\s\S]*?```/g, " ")            // 代码块
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")      // 图片
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")    // 链接保留文字
        .replace(/[#>*`~_|-]/g, "")                 // 其余标记
        .replace(/\s+/g, " ")
        .trim();

    if (text.length <= length) return text;
    // 截断时避免把最后一个词切一半
    return text.slice(0, length).replace(/\s+\S*$/, "") + "…";
}

/**
 * 生成 GitHub Raw 链接。
 * 例如：https://raw.githubusercontent.com/EOZT-YKDX/blog/main/content/posts/xxx.md
 */
function buildRawUrl(postsDir, filename) {
    const g = CONFIG.github;
    const prefix = postsDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    return "https://raw.githubusercontent.com/"
        + g.user + "/" + g.repo + "/" + g.branch + "/"
        + prefix + "/" + filename;
}

// ========== 主流程 ==========
function main() {
    const postsDir = path.join(__dirname, CONFIG.postsDir);
    const outputPath = path.join(__dirname, CONFIG.outputPath);

    if (!fs.existsSync(postsDir)) {
        console.error("[generate-archive] 未找到文章目录：" + postsDir);
        process.exit(1);
    }

    // 1. 扫描目录下所有 .md 文件
    const files = fs.readdirSync(postsDir)
        .filter(function (name) { return /\.md$/i.test(name); })
        .map(function (name) { return path.join(postsDir, name); });

    // 2. 逐文件提取元数据
    const items = files.map(function (file) {
        const raw = fs.readFileSync(file, "utf-8");
        const parsed = parseFrontmatter(raw);
        const data = parsed.data;
        const fromName = parseFilename(file);

        const date = normalizeDate(data.date) || (fromName && fromName.date) || "";
        const title = data.title
            || (fromName && fromName.title)
            || path.basename(file, path.extname(file));
        const desc = data.desc || data.description || data.summary || data.excerpt
            || extractExcerpt(parsed.body, CONFIG.excerptLength);
        const url = buildRawUrl(CONFIG.postsDir, path.basename(file));

        return { date: date, title: title, desc: desc, url: url };
    });

    // 无法确定日期的文章会破坏时间线排序，跳过并给出提示
    const valid = items.filter(function (item) {
        if (item.date) return true;
        console.warn("[generate-archive] 跳过（无法确定日期）：" + item.title);
        return false;
    });

    // 3. 按日期降序（最新在前）。YYYY/MM/DD 补零后字典序即时间序。
    valid.sort(function (a, b) {
        return b.date.localeCompare(a.date);
    });

    // 4. 读取已有 archive.json，保留 label / title / lead 等站点元信息
    let meta = {};
    if (CONFIG.preserveMeta) {
        try {
            const existing = JSON.parse(fs.readFileSync(outputPath, "utf-8"));
            if (existing && existing.archive) meta = existing.archive;
        } catch (e) {
            // 输出文件不存在或损坏：走默认元信息
        }
    }

    const archive = {
        label: meta.label || "archive / 归档",
        title: meta.title || "归档",
        lead: meta.lead || "所有记录的按时回溯，回忆曾经美好的瞬间",
        items: valid
    };

    // 5. 写出（2 空格缩进 + 结尾换行，便于阅读与 git diff）
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify({ archive: archive }, null, 2) + "\n", "utf-8");

    console.log("[generate-archive] 完成：共 " + valid.length + " 篇 -> " + outputPath);
}

main();