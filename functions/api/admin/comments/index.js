/**
 * 评论审核后台：列表
 * GET /api/admin/comments?status=pending|approved|spam|all
 * 依赖 Cloudflare Access 保护 /api/admin/*（控制台配置，无需代码校验）
 */

const ALLOWED_STATUS = new Set(["pending", "approved", "spam", "all"]);

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

export async function onRequestGet({ request, env }) {
    const status = new URL(request.url).searchParams.get("status") || "pending";

    if (!ALLOWED_STATUS.has(status)) {
        return json({ ok: false, error: "无效的状态" }, 400);
    }

    let results;
    if (status === "all") {
        const r = await env.DB.prepare(
            "SELECT id, page_slug, nickname, email, website, content, status, ip_hash, created_at FROM comments ORDER BY created_at DESC"
        ).all();
        results = r.results;
    } else {
        const r = await env.DB.prepare(
            "SELECT id, page_slug, nickname, email, website, content, status, ip_hash, created_at FROM comments WHERE status = ?1 ORDER BY created_at DESC"
        ).bind(status).all();
        results = r.results;
    }

    // 后台路径受 Access 保护，email / ip_hash 仅在此返回
    return json({ comments: results });
}