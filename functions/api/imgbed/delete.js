/**
 * 图床删除代理
 * 路由：DELETE /api/imgbed/delete?path=/file/xxx.jpg
 * 作用：把相对路径拼到图床删除接口并服务端注入 Authorization 转发。
 * 安全：API Token 只存在环境变量 IMGBED_API_TOKEN。
 */

const UPSTREAM = "https://fileassets.us.ci";

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

export async function onRequestDelete({ request, env }) {
    const token = env.IMGBED_API_TOKEN;
    if (!token) {
        return json({ ok: false, error: "服务端未配置 IMGBED_API_TOKEN" }, 500);
    }

    const filePath = new URL(request.url).searchParams.get("path") || "";

    // 仅允许 /file/ 开头且不含路径穿越，防止代理被当作任意删除工具滥用
    if (filePath.indexOf("/file/") !== 0 || filePath.indexOf("..") !== -1) {
        return json({ ok: false, error: "非法的文件路径" }, 400);
    }

    let upstream;
    try {
        upstream = await fetch(UPSTREAM + "/api/manage/delete" + filePath, {
            method: "GET",
            headers: { Authorization: "Bearer " + token }
        });
    } catch (error) {
        return json({ ok: false, error: "无法连接图床服务，请稍后重试" }, 502);
    }

    let data = null;
    try {
        data = await upstream.json();
    } catch (error) {
        /* 上游返回非 JSON 时忽略 */
    }

    return json(
        { ok: upstream.ok, data: data, status: upstream.status },
        upstream.ok ? 200 : upstream.status || 500
    );
}