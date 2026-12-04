/**
 * 图床代理访问口令校验
 * 路由：/api/imgbed/* 的所有请求都会先经过这里
 * 作用：校验前端通过 X-Admin-Password 请求头传来的访问口令，
 *       与 环境变量 ADMIN_PASSWORD 比对，通过后才放行到 upload.js / delete.js。
 * 安全：口令只存在服务端环境变量，前端仅在会话内暂存，绝不写死。
 */

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

export async function onRequest({ request, env, next }) {
    const url = new URL(request.url);

    // 文件列表是公开只读接口（供「网络相册」页使用），无需访问口令
    if (request.method === "GET" && url.pathname.endsWith("/list")) {
        return next();
    }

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