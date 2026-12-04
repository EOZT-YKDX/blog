/**
 * 图床工具函数（前端）
 * 所有请求都打到本站同源代理 /api/imgbed/*，API Token 只留在服务端，前端永远不接触。
 * 访问口令通过 X-Admin-Password 请求头随请求发送，由服务端与 ADMIN_PASSWORD 环境变量比对。
 * 通过 window.ImgBed 暴露给页面使用。
 */

(function () {
    "use strict";

    // 当前会话的访问口令，由页面解锁后调用 setPassword 写入
    let password = "";

    // 口令错误时给错误对象打标记，供页面识别并回到解锁界面
    function authError(message) {
        const error = new Error(message);
        error.passwordRequired = true;
        return error;
    }

    /**
     * 设置访问口令，随每次请求发送；传空值即清除
     * @param {string} value 访问口令
     */
    function setPassword(value) {
        password = value || "";
    }

    /**
     * 上传图片
     * @param {File} file 要上传的图片文件
     * @param {Function} [onProgress] 上传进度回调，参数为 0~100 的整数
     * @returns {Promise<{src: string, url: string}>} 成功返回相对路径与完整访问链接
     */
    function uploadFile(file, onProgress) {
        return new Promise(function (resolve, reject) {
            const xhr = new XMLHttpRequest();
            xhr.open("POST", "/api/imgbed/upload");

            if (password) {
                xhr.setRequestHeader("X-Admin-Password", password);
            }

            // 用 XHR 的 upload 事件上报进度，fetch 无法直接获取上传进度
            if (xhr.upload && typeof onProgress === "function") {
                xhr.upload.onprogress = function (event) {
                    if (event.lengthComputable) {
                        onProgress(Math.round((event.loaded / event.total) * 100));
                    }
                };
            }

            xhr.onload = function () {
                let json = null;
                try {
                    json = JSON.parse(xhr.responseText);
                } catch (error) {
                    /* 响应非 JSON 时按失败处理 */
                }

                if (xhr.status >= 200 && xhr.status < 300 && json && json.ok) {
                    resolve({ src: json.src, url: json.url });
                } else if (json && json.passwordRequired) {
                    reject(authError(json.error || "访问口令错误"));
                } else {
                    const message = json && json.error ? json.error : "上传失败（HTTP " + xhr.status + "）";
                    reject(new Error(message));
                }
            };

            xhr.onerror = function () {
                reject(new Error("网络异常，上传失败"));
            };

            const formData = new FormData();
            formData.append("file", file);
            xhr.send(formData);
        });
    }

    /**
     * 删除图片
     * @param {string} filePath 文件相对路径，形如 /file/xxx.jpg
     * @returns {Promise<object>} 成功返回服务端响应数据
     */
    function deleteFile(filePath) {
        const headers = {};
        if (password) {
            headers["X-Admin-Password"] = password;
        }

        return fetch("/api/imgbed/delete?path=" + encodeURIComponent(filePath), {
            method: "DELETE",
            headers: headers
        })
            .then(function (response) {
                return response.json()
                    .catch(function () {
                        return {};
                    })
                    .then(function (data) {
                        return { status: response.status, data: data };
                    });
            })
            .then(function (result) {
                if (result.status >= 200 && result.status < 300 && result.data && result.data.ok) {
                    return result.data;
                }
                if (result.data && result.data.passwordRequired) {
                    throw authError(result.data.error || "访问口令错误");
                }
                const message = result.data && result.data.error ? result.data.error : "删除失败（HTTP " + result.status + "）";
                throw new Error(message);
            });
    }

    window.ImgBed = {
        uploadFile: uploadFile,
        deleteFile: deleteFile,
        setPassword: setPassword
    };
})();