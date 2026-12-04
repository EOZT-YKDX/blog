/**
 * 图床管理页渲染
 * 数据来自 data/imgbed.json：首屏文案
 * 上传与删除交互依赖 window.ImgBed（static/js/common/imgbed.js），
 * 所有请求都走同源代理 /api/imgbed/*，API Token 只留在服务端，前端全程不接触。
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // 复制文本：优先走剪贴板 API，非安全上下文下用临时文本域兜底
    function copyText(text, button) {
        const done = function () {
            const original = button.textContent;
            button.textContent = "已复制";
            window.setTimeout(function () {
                button.textContent = original;
            }, 1500);
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, function () {
                fallbackCopy(text, done);
            });
            return;
        }

        fallbackCopy(text, done);
    }

    function fallbackCopy(text, done) {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();

        try {
            document.execCommand("copy");
            done();
        } catch (error) {
            console.error("复制失败：", error);
        }

        document.body.removeChild(area);
    }

    // 状态提示：成功用信号色、失败用警示色
    function setMessage(el, text, kind) {
        el.textContent = text || "";
        el.classList.remove("imgbed-error", "imgbed-success");
        if (kind) el.classList.add(kind);
    }

    /* ========== 上传区块 ========== */

    function buildUploader(onAuthError) {
        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        body.appendChild(create("h2", "block-title", "上传图片"));

        // 文件选择区：点击或拖拽均可
        const zone = create("div", "imgbed-zone");
        zone.setAttribute("role", "button");
        zone.tabIndex = 0;

        const input = create("input", "imgbed-file-input");
        input.type = "file";
        input.accept = "image/*";
        zone.appendChild(input);

        zone.appendChild(create("p", "imgbed-zone-hint", "点击选择或拖拽图片到此处"));
        body.appendChild(zone);

        // 预览区：先展示本地数据预览，成功后替换为图床直链
        const preview = create("div", "imgbed-preview");
        preview.hidden = true;

        const previewImage = create("img", "imgbed-preview-image");
        previewImage.alt = "图片预览";
        preview.appendChild(previewImage);
        body.appendChild(preview);

        // 上传进度条
        const progress = create("div", "imgbed-progress");
        progress.hidden = true;

        const progressBar = create("div", "imgbed-progress-bar");
        progress.appendChild(progressBar);
        body.appendChild(progress);

        // 上传结果：完整直链 + 一键复制
        const result = create("div", "imgbed-result");
        result.hidden = true;

        const url = create("code", "imgbed-result-url");
        url.textContent = "";

        const copyBtn = create("button", "imgbed-btn imgbed-btn-copy", "复制链接");
        copyBtn.type = "button";

        result.appendChild(url);
        result.appendChild(copyBtn);
        body.appendChild(result);

        const message = create("p", "imgbed-message");
        message.setAttribute("role", "status");
        message.setAttribute("aria-live", "polite");
        body.appendChild(message);

        // 本地预览：用 FileReader 转 data URL，兼容现有 CSP 的 img-src data:
        function showPreview(file) {
            if (!file || file.type.indexOf("image/") !== 0) return;

            const reader = new FileReader();
            reader.onload = function () {
                previewImage.src = reader.result;
                preview.hidden = false;
            };
            reader.readAsDataURL(file);
        }

        function startUpload(file) {
            if (!file) return;

            if (file.type.indexOf("image/") !== 0) {
                setMessage(message, "请选择图片文件。", "imgbed-error");
                return;
            }

            setMessage(message, "上传中…", "");
            result.hidden = true;
            progress.hidden = false;
            progressBar.style.width = "0%";

            window.ImgBed.uploadFile(file, function (percent) {
                progressBar.style.width = percent + "%";
            })
                .then(function (res) {
                    progressBar.style.width = "100%";
                    progress.hidden = true;

                    url.textContent = res.url;
                    result.hidden = false;

                    // 成功后展示图床直链预览
                    previewImage.src = res.url;
                    preview.hidden = false;

                    setMessage(message, "上传成功。", "imgbed-success");
                    input.value = "";
                })
                .catch(function (error) {
                    progress.hidden = true;
                    if (error && error.passwordRequired) {
                        onAuthError();
                        return;
                    }
                    setMessage(message, error.message || "上传失败。", "imgbed-error");
                });
        }

        function pick() {
            input.click();
        }

        zone.addEventListener("click", function (event) {
            // 忽略从隐藏输入冒泡上来的点击，避免 input.click() 触发自身导致递归
            if (event.target === input) return;
            pick();
        });

        zone.addEventListener("keydown", function (event) {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                pick();
            }
        });

        input.addEventListener("change", function () {
            const file = input.files && input.files[0];
            if (!file) return;

            showPreview(file);
            setMessage(message, "", "");
            startUpload(file);
        });

        // 拖拽上传
        zone.addEventListener("dragover", function (event) {
            event.preventDefault();
            zone.classList.add("imgbed-zone-drag");
        });

        zone.addEventListener("dragleave", function () {
            zone.classList.remove("imgbed-zone-drag");
        });

        zone.addEventListener("drop", function (event) {
            event.preventDefault();
            zone.classList.remove("imgbed-zone-drag");

            const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
            if (!file) return;

            showPreview(file);
            setMessage(message, "", "");
            startUpload(file);
        });

        copyBtn.addEventListener("click", function () {
            if (url.textContent) copyText(url.textContent, copyBtn);
        });

        block.appendChild(body);
        return block;
    }

    /* ========== 删除区块 ========== */

    function buildDeleter(onAuthError) {
        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        body.appendChild(create("h2", "block-title", "删除图片"));

        body.appendChild(create("p", "block-text", "输入图床文件相对路径（形如 /file/xxx.jpg），即可删除对应文件。"));

        const field = create("div", "imgbed-delete-row");

        const input = create("input", "imgbed-delete-input");
        input.type = "text";
        input.placeholder = "/file/xxx.jpg";
        input.autocomplete = "off";

        const deleteBtn = create("button", "imgbed-btn", "删除文件");
        deleteBtn.type = "button";

        field.appendChild(input);
        field.appendChild(deleteBtn);
        body.appendChild(field);

        const message = create("p", "imgbed-message");
        message.setAttribute("role", "status");
        message.setAttribute("aria-live", "polite");
        body.appendChild(message);

        deleteBtn.addEventListener("click", function () {
            const path = input.value.trim();

            if (!path) {
                setMessage(message, "请输入文件路径。", "imgbed-error");
                input.focus();
                return;
            }

            if (path.indexOf("/file/") !== 0) {
                setMessage(message, "路径需以 /file/ 开头。", "imgbed-error");
                input.focus();
                return;
            }

            setMessage(message, "删除中…", "");
            deleteBtn.disabled = true;

            window.ImgBed.deleteFile(path)
                .then(function () {
                    setMessage(message, "删除成功。", "imgbed-success");
                    input.value = "";
                })
                .catch(function (error) {
                    if (error && error.passwordRequired) {
                        onAuthError();
                        return;
                    }
                    setMessage(message, error.message || "删除失败。", "imgbed-error");
                })
                .then(function () {
                    deleteBtn.disabled = false;
                });
        });

        block.appendChild(body);
        return block;
    }

    /* ========== 访问口令解锁 ========== */

    // 口令仅保存在 sessionStorage（关闭标签页即失效），不落盘，也不写进源码
    const PASSWORD_KEY = "imgbed_password";

    function clearPassword() {
        try {
            window.sessionStorage.removeItem(PASSWORD_KEY);
        } catch (error) {
            /* 忽略存储异常 */
        }
        if (window.ImgBed && typeof window.ImgBed.setPassword === "function") {
            window.ImgBed.setPassword("");
        }
    }

    function buildPasswordGate(onUnlock) {
        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        body.appendChild(create("h2", "block-title", "访问口令"));

        body.appendChild(create("p", "block-text", "这是一个私有工具页，请输入访问口令后使用。"));

        const row = create("div", "imgbed-password-row");

        const input = create("input", "imgbed-password-input");
        input.type = "password";
        input.placeholder = "访问口令";
        input.autocomplete = "current-password";

        const unlockBtn = create("button", "imgbed-btn", "解锁");
        unlockBtn.type = "button";

        row.appendChild(input);
        row.appendChild(unlockBtn);
        body.appendChild(row);

        const message = create("p", "imgbed-message");
        message.setAttribute("role", "status");
        message.setAttribute("aria-live", "polite");
        body.appendChild(message);

        function unlock() {
            const value = input.value.trim();
            if (!value) {
                setMessage(message, "请输入访问口令。", "imgbed-error");
                input.focus();
                return;
            }

            try {
                window.sessionStorage.setItem(PASSWORD_KEY, value);
            } catch (error) {
                /* 忽略存储异常，口令仍随本次请求生效 */
            }

            if (window.ImgBed && typeof window.ImgBed.setPassword === "function") {
                window.ImgBed.setPassword(value);
            }

            onUnlock();
        }

        unlockBtn.addEventListener("click", unlock);
        input.addEventListener("keydown", function (event) {
            if (event.key === "Enter") {
                event.preventDefault();
                unlock();
            }
        });

        block.appendChild(body);
        return block;
    }

    // 口令错误或手动锁定时回到解锁界面
    function renderGate() {
        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(buildPasswordGate(renderTools));
    }

    function onAuthError() {
        clearPassword();
        renderGate();
    }

    // 解锁后展示上传与删除工具，顶部提供手动锁定入口
    function renderTools() {
        App.pageBody.innerHTML = "";

        const lockRow = create("div", "imgbed-lock-row");
        lockRow.appendChild(create("p", "label", "已解锁"));

        const lockBtn = create("button", "imgbed-btn imgbed-btn-lock", "锁定");
        lockBtn.type = "button";
        lockBtn.addEventListener("click", function () {
            clearPassword();
            renderGate();
        });

        lockRow.appendChild(lockBtn);
        App.pageBody.appendChild(lockRow);

        App.pageBody.appendChild(buildUploader(onAuthError));
        App.pageBody.appendChild(buildDeleter(onAuthError));
    }

    App.register("imgbed", function renderImgBed(imgbed) {
        if (!imgbed || !App.pageBody) return;

        App.renderHead(imgbed);

        let saved = "";
        try {
            saved = window.sessionStorage.getItem(PASSWORD_KEY) || "";
        } catch (error) {
            /* 忽略存储异常 */
        }

        if (saved && window.ImgBed && typeof window.ImgBed.setPassword === "function") {
            window.ImgBed.setPassword(saved);
        }

        if (saved) {
            renderTools();
        } else {
            renderGate();
        }
    });
})();