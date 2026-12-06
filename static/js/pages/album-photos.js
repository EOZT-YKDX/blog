/**
 * 相册照片数据源
 * 从同源代理 /api/imgbed/list 一次性拉取 /album 目录树下的全部图片，
 * 按子目录 path（即相册 id，如 ancient-town、night-market）分组后提供给相册页使用，
 * 替代原先对本地 ./static/img/album/ 的逐张 HEAD 探测。
 * 对外暴露 albumPhotos.load / findCover / scanPhotos，接口与原探测版本保持一致。
 */

(function () {
    "use strict";

    const LIST_API = "/api/imgbed/list";

    // 只拉取一次并复用同一个 Promise，列表页每张卡片共享同一份数据，避免重复请求
    let cache = null;

    function load() {
        if (!cache) {
            cache = fetch(LIST_API, { cache: "no-store" })
                .then(function (response) {
                    if (!response.ok) {
                        throw new Error("相册接口返回 HTTP " + response.status);
                    }

                    const contentType = response.headers.get("Content-Type") || "";
                    if (contentType.indexOf("application/json") === -1) {
                        throw new Error(
                            "相册接口返回的不是 JSON（Content-Type: " +
                            (contentType || "无") +
                            "），可能是 Functions 未部署或路由被 SPA 回退覆盖"
                        );
                    }

                    return response.json();
                })
                .then(function (data) {
                    if (!data || data.ok !== true) {
                        throw new Error((data && data.error) || "相册加载失败。");
                    }
                    return data.items || [];
                })
                .catch(function (error) {
                    console.error(
                        "[album] 图床相册数据加载失败：",
                        error && error.message ? error.message : error
                    );
                    return [];
                });
        }

        return cache;
    }

    // 按子目录 path 分组：path 即相册 id
    function groupByPath(items) {
        const map = {};
        items.forEach(function (item) {
            if (!item || !item.url) return;
            const path = item.path || "";
            if (!map[path]) map[path] = [];
            map[path].push(item);
        });
        return map;
    }

    // 从文件名开头提取数字序号（如 "12.webp" → 12）；非数字文件名归到末尾
    function filenameNumber(item) {
        const match = String((item && item.name) || "").match(/^(\d+)/);
        return match ? parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
    }

    // 同一相册内的照片排序：按文件名数字序号升序（1、2、3…），同名时按自然序兜底
    function sortPhotos(items) {
        return items.slice().sort(function (a, b) {
            const an = filenameNumber(a);
            const bn = filenameNumber(b);
            if (an !== bn) return an - bn;
            return String(a.name || "").localeCompare(String(b.name || ""), "zh-CN", {
                numeric: true
            });
        });
    }

    // 按 path 分组并排序，返回 { path: [item, ...] }，列表页与详情页复用同一份数据
    function groups() {
        return load().then(function (items) {
            const map = groupByPath(items);
            Object.keys(map).forEach(function (path) {
                map[path] = sortPhotos(map[path]);
            });
            return map;
        });
    }

    // 封面：取该相册第一张照片，没有则返回空串（交由页面占位图标）
    function findCover(id) {
        return groups().then(function (map) {
            const photos = map[id] || [];
            return photos.length ? photos[0].url : "";
        });
    }

    // 详情：返回该相册全部照片的完整直链，按时间顺序排列
    function scanPhotos(id) {
        return groups().then(function (map) {
            return (map[id] || []).map(function (photo) {
                return photo.url;
            });
        });
    }

    window.albumPhotos = {
        load: load,
        groups: groups,
        findCover: findCover,
        scanPhotos: scanPhotos
    };
})();