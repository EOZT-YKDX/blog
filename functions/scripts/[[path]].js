/**
 * 屏蔽本地构建脚本目录
 * 路由：/scripts/* 的所有请求
 * 作用：scripts/ 目录存放本地构建脚本（如 generate-archive.js），
 *       不应被公开访问。Pages Functions 优先级高于静态资源，
 *       因此这里直接返回 404，覆盖可能被部署到线上的脚本文件。
 */

export async function onRequest() {
    return new Response("Not Found", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
}