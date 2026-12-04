/**
 * 评论审核后台：删除
 * DELETE /api/admin/comments/:id
 * 依赖 Cloudflare Access 保护 /api/admin/*
 */

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

export async function onRequestDelete({ env, params }) {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return json({ ok: false, error: "无效的评论 ID" }, 400);
    }

    const result = await env.DB.prepare(
        "DELETE FROM comments WHERE id = ?1"
    ).bind(id).run();

    if (!result || result.changes === 0) {
        return json({ ok: false, error: "评论不存在" }, 404);
    }

    return json({ ok: true });
}