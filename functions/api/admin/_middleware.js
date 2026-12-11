/**
 * 评论审核后台访问口令校验（代码级兜底）
 * 路由：/api/admin/* 的所有请求都会先经过这里（列表 / 通过 / 垃圾 / 删除）
 * 作用：校验前端通过 X-Admin-Password 请求头传来的访问口令，
 *       与环境变量 ADMIN_PASSWORD 比对，通过后才放行到 comments 路由。
 * 定位：作为 Cloudflare Access（网络层）之外的代码级第二道防线，防 Access 漏配。
 * 安全：口令只存在服务端环境变量，前端仅在会话内暂存，绝不写死。
 */

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

export async function onRequest({ request, env, next }) {
    // 管理后台没有任何公开只读接口，所有 /api/admin/* 一律要求口令
    const expected = env.ADMIN_PASSWORD;
    if (!expected) {
        return json({ ok: false, error: "服务端未配置 ADMIN_PASSWORD" }, 500);
    }

    const provided = request.headers.get("X-Admin-Password") || "";
    if (provided !== expected) {
        // passwordRequired 供前端识别：口令错误时回到解锁界面重新输入
        return json({ ok: false, error: "访问口令错误", passwordRequired: true }, 401);
    }

    return next();
}