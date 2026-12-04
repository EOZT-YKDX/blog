-- 联系页评论表（D1 / SQLite）
CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    page_slug TEXT NOT NULL,
    nickname TEXT NOT NULL,
    email TEXT,
    website TEXT,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',   -- pending / approved / spam
    ip_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 前台按页面读取已审核评论、后台按状态筛选的复合索引
CREATE INDEX IF NOT EXISTS idx_comments_page_status ON comments (page_slug, status);
CREATE INDEX IF NOT EXISTS idx_comments_created_at ON comments (created_at);

-- 限流计数表（D1 实现，替代 KV，写入配额更充裕）
CREATE TABLE IF NOT EXISTS rate_limits (
    ip_hash TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0
);