/**
 * 图床上传代理
 * 路由：POST /api/imgbed/upload
 * 作用：接收前端 multipart/form-data（字段名 file），服务端注入 Authorization 后转发到自建图床。
 * 安全：API Token 只存在环境变量 IMGBED_API_TOKEN，绝不出现在前端源码中。
 */

const UPSTREAM = "https://fileassets.us.ci";

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

// 图床各版本返回结构不一，递归找出第一个以 /file/ 开头的相对路径作为文件地址
function findSrc(node) {
    if (!node) return "";
    if (typeof node === "string") {
        return node.indexOf("/file/") === 0 ? node : "";
    }
    if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i += 1) {
            const found = findSrc(node[i]);
            if (found) return found;
        }
        return "";
    }
    if (typeof node === "object") {
        if (typeof node.src === "string") {
            const found = findSrc(node.src);
            if (found) return found;
        }
        const keys = Object.keys(node);
        for (let i = 0; i < keys.length; i += 1) {
            if (keys[i] === "src") continue;
            const found = findSrc(node[keys[i]]);
            if (found) return found;
        }
    }
    return "";
}

export async function onRequestPost({ request, env }) {
    const token = env.IMGBED_API_TOKEN;
    if (!token) {
        return json({ ok: false, error: "服务端未配置 IMGBED_API_TOKEN" }, 500);
    }

    let formData;
    try {
        formData = await request.formData();
    } catch (error) {
        return json({ ok: false, error: "请求必须是 multipart/form-data" }, 400);
    }

    const file = formData.get("file");
    if (!file || typeof file === "string") {
        return json({ ok: false, error: "缺少 file 字段" }, 400);
    }

    let upstream;
    try {
        upstream = await fetch(UPSTREAM + "/upload", {
            method: "POST",
            headers: { Authorization: "Bearer " + token },
            body: formData
        });
    } catch (error) {
        return json({ ok: false, error: "无法连接图床服务，请稍后重试" }, 502);
    }

    let data = null;
    try {
        data = await upstream.json();
    } catch (error) {
        /* 上游返回非 JSON 时忽略，走下方失败分支 */
    }

    const src = findSrc(data);
    if (upstream.ok && src) {
        return json({ ok: true, src: src, url: UPSTREAM + src });
    }

    const message = data && (data.message || data.msg || data.error);
    return json(
        { ok: false, error: message || "上游上传失败（HTTP " + upstream.status + "）", upstream: data },
        upstream.status || 500
    );
}