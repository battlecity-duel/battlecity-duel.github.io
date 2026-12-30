"use strict";

// This preference stays in the local store, outside of sync, DPK and match records.
function matchBanner(stats) {
  const key = "dashboard-cover-v1";
  const results = div("results");
  for (const [name, label] of [["w", "승"], ["l", "패"], ["d", "무"]])
    results.append(div(name, bold(stats.all[name]), label));
  const summary = div("summary",
    div("winLabel", "매치 승률"),
    div("rate", bold(stats.all.w + stats.all.l ? stats.all.rate.slice(0, -1) : "—"), node("span", "", "%")),
    row(div("matches", "총 " + stats.all.n + "전"), results));
  const action = node("button", "coverAction");
  action.type = "button";
  action.setAttribute("aria-haspopup", "dialog");
  const photoIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(photoIcon.namespaceURI, "path");
  photoIcon.setAttribute("viewBox", "0 0 24 24");
  photoIcon.setAttribute("aria-hidden", "true");
  path.setAttribute("d", "M5 4H19Q21 4 21 6V18Q21 20 19 20H5Q3 20 3 18V6Q3 4 5 4ZM3 16L8 11L13 16L16 13L21 18M16 7A1.5 1.5 0 1 0 16 10A1.5 1.5 0 1 0 16 7");
  photoIcon.append(path);
  action.append(photoIcon, "배경 설정");

  const cover = div("winCover", summary, action);
  const hero = div("hero dashboardHero", cover,
    div("numbers",
      metric("참가 대회", stats.entries + "회"), metric("입상", stats.places + "회"),
      metric("현재 연승", stats.streak + "연승"), metric("최고 연승", stats.best + "연승")));
  let saved = null, disposed = false, closeEditor = null;
  const centered = () => ({ x: 50, y: 50, zoom: 100 });

  // Cover and preview share the same focal point, even after rotating a phone.
  function placePhoto(img, state) {
    const pos = state.x + "% " + state.y + "%";
    img.style.objectPosition = pos;
    img.style.transformOrigin = pos;
    img.style.transform = "scale(" + state.zoom / 100 + ")";
  }
  function photoLayer(parent) {
    const img = node("img", "coverPhoto");
    img.alt = "";
    img.draggable = false;
    parent.prepend(img);
    let active = null, url = null;
    return (state) => {
      const blob = state && state.blob;
      if (blob !== active) {
        if (url) URL.revokeObjectURL(url);
        url = null;
        active = blob;
        if (blob) img.src = url = URL.createObjectURL(blob);
        else img.removeAttribute("src");
      }
      img.hidden = !blob;
      parent.classList.toggle("hasCover", !!blob);
      if (blob) placePhoto(img, state);
    };
  }
  const paint = photoLayer(cover);
  paint(null);
  action.disabled = true;
  read(key).then((value) => {
    if (disposed) return;
    if (value && value.blob instanceof Blob) {
      saved = {blob: value.blob, x: clamp(+value.x || 0, 0, 100),
        y: clamp(+value.y || 0, 0, 100), zoom: clamp(+value.zoom || 100, 100, 300)};
      paint(saved);
    }
  }).catch(() => {
    if (!disposed) toast("배경을 불러오지 못했습니다. 기기 저장 공간을 확인하세요.");
  }).then(() => { action.disabled = false; });
  cleanup = () => {
    disposed = true;
    if (closeEditor) closeEditor();
    paint(null);
  };
  action.onclick = () => {
    if (closeEditor || disposed) return;
    let draft = saved && {...saved}, drag = null, loading = false, saving = false, closed = false;
    const modal = node("dialog", "coverDialog");
    const title = h("매치 승률 배경");
    title.id = "coverTitle";
    modal.setAttribute("aria-labelledby", title.id);
    const note = hint("이 기기에만 저장됩니다. 전적과 함께 공유되지 않습니다.");
    const problem = div("coverError");
    problem.setAttribute("role", "alert");
    const input = node("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp";
    input.hidden = true;
    const choose = node("button", "coverChoose", "이미지 선택");
    choose.type = "button";
    choose.onclick = () => input.click();
    const empty = div("coverEmpty", photoIcon.cloneNode(true), bold("배경 이미지 선택"),
      node("small", "", "JPG · PNG · WebP  /  최대 32MB"));
    const pick = node("button", "coverPick", empty);
    pick.type = "button";
    pick.onclick = () => input.click();
    const scaled = summary.cloneNode(true);
    scaled.setAttribute("aria-hidden", "true");
    const view = div("coverSample", scaled);
    const preview = photoLayer(view);
    view.tabIndex = 0;
    view.setAttribute("role", "group");
    view.setAttribute("aria-label", "배경 미리보기. 드래그하거나 방향키로 위치를 조절하세요.");
    const zoom = node("input");
    Object.assign(zoom, { type: "range", min: "100", max: "300", step: "1" });
    zoom.setAttribute("aria-label", "배경 확대");
    const percent = node("output");
    const reset = btn("위치 초기화", () => {
      if (draft) { Object.assign(draft, centered()); position(); }
    }, "ghost");
    const erase = btn("배경 비우기", () => {
      draft = null;
      problem.textContent = "";
      render();
      pick.focus();
    }, "danger");
    const tools = div("coverTools",
      div("coverHint", "이미지를 끌어 위치를 맞추세요."),
      div("coverZoom", node("span", "", "확대"), zoom, percent, reset),
      div("coverActions", choose, erase));
    const cancel = btn("취소", () => close());
    const apply = node("button", "primary", "저장");
    apply.type = "button";
    const footer = div("coverFooter", cancel, apply);
    modal.append(title, note, input, pick, view, tools, problem, footer);

    function fit() {
      if (closed || !draft) return;
      const scale = view.clientWidth / Math.max(1, cover.clientWidth);
      view.style.height = Math.round(cover.clientHeight * scale) + "px";
      scaled.style.width = cover.clientWidth + "px";
      scaled.style.height = cover.clientHeight + "px";
      scaled.style.transform = "scale(" + scale + ")";
    }
    function position() {
      preview(draft);
      if (!draft) return;
      zoom.value = String(draft.zoom);
      percent.textContent = draft.zoom + "%";
    }
    function render() {
      pick.hidden = !!draft;
      tools.hidden = view.hidden = !draft;
      const blocked = loading || saving;
      for (const b of [pick, choose, erase, reset, zoom]) b.disabled = blocked;
      cancel.disabled = saving;
      apply.disabled = blocked || (!draft && !saved);
      apply.textContent = saving ? "저장 중…" : "저장";
      choose.textContent = loading ? "불러오는 중…" : "이미지 변경";
      if (!draft) empty.querySelector("strong").textContent = loading
        ? "불러오는 중…" : saved ? "새 이미지 선택" : "배경 이미지 선택";
      note.textContent = !draft && saved
        ? "저장하면 배경이 비워집니다. 취소하면 기존 이미지가 유지됩니다."
        : "이 기기에만 저장됩니다. 전적과 함께 공유되지 않습니다.";
      position();
      fit();
    }
    function close() {
      if (closed || (saving && !disposed)) return;
      closed = true;
      window.removeEventListener("resize", fit);
      if (subBack === back) subBack = null;
      closeEditor = null;
      preview(null);
      if (modal.open) modal.close();
      modal.remove();
      if (!disposed) action.focus();
    }
    function back() {
      if (saving) subBack = back;
      else close();
    }
    async function loadPhoto(file) {
      if (!file || loading || saving || closed) return;
      loading = true;
      problem.textContent = "";
      render();
      try {
        check(/^image\/(jpeg|png|webp)$/i.test(file.type),
          "JPG, PNG, WebP 이미지를 선택하세요.");
        check(file.size && file.size <= 32 * 1024 * 1024, "32MB 이하의 이미지를 선택하세요.");
        const img = await image(file).catch(() => null);
        if (closed) return;
        check(img && img.naturalWidth && img.naturalHeight, "이미지를 열지 못했습니다. 다른 파일을 선택하세요.");
        const w = img.naturalWidth, h = img.naturalHeight;
        check(w * h <= 64000000, "사진 해상도가 너무 큽니다. 6,400만 화소 이하로 줄여 주세요.");
        const factor = Math.min(1, 2560 / Math.max(w, h));
        const c = canvas(w * factor, h * factor);
        const g = c.getContext("2d");
        g.imageSmoothingQuality = "high";
        g.drawImage(img, 0, 0, c.width, c.height);
        const blob = await new Promise((ok) => c.toBlob(ok, "image/webp", 0.94));
        c.width = c.height = 1;
        check(blob, "이미지를 처리할 수 없습니다. 더 작은 파일을 선택하세요.");
        if (!closed) draft = {blob, ...centered()};
      } catch (err) {
        problem.textContent = err.message || "이미지를 읽지 못했습니다.";
      } finally {
        loading = false;
        if (!closed) render();
      }
    }
    input.onchange = () => {
      const file = input.files[0];
      input.value = "";
      loadPhoto(file);
    };
    modal.ondragover = (e) => e.preventDefault();
    modal.ondrop = (e) => {
      e.preventDefault();
      loadPhoto(e.dataTransfer.files[0]);
    };
    zoom.oninput = () => { if (draft) { draft.zoom = +zoom.value; position(); } };
    view.onpointerdown = (e) => {
      if (!draft || saving || loading || drag || e.button !== 0) return;
      const img = view.querySelector("img");
      if (!img.naturalWidth) return;
      const w = view.clientWidth, h = view.clientHeight;
      const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight) * draft.zoom / 100;
      drag = {id: e.pointerId, x: e.clientX, y: e.clientY, px: draft.x, py: draft.y,
        dx: img.naturalWidth * scale - w, dy: img.naturalHeight * scale - h};
      view.setPointerCapture(e.pointerId);
    };
    view.onpointermove = (e) => {
      if (!draft || !drag || saving || e.pointerId !== drag.id) return;
      if (drag.dx > 0.5) draft.x = clamp(drag.px - (e.clientX - drag.x) * 100 / drag.dx, 0, 100);
      if (drag.dy > 0.5) draft.y = clamp(drag.py - (e.clientY - drag.y) * 100 / drag.dy, 0, 100);
      position();
    };
    view.onlostpointercapture = view.onpointerup = view.onpointercancel = () => { drag = null; };
    view.onkeydown = (e) => {
      if (!draft || saving || loading) return;
      const delta = { ArrowLeft: [1,0], ArrowRight: [-1,0], ArrowUp: [0,1], ArrowDown: [0,-1] }[e.key];
      if (!delta) return;
      e.preventDefault();
      draft.x = clamp(draft.x + delta[0] * 3, 0, 100);
      draft.y = clamp(draft.y + delta[1] * 3, 0, 100);
      position();
    };
    apply.onclick = async () => {
      if (saving || loading || closed) return;
      saving = true;
      problem.textContent = "";
      render();
      try {
        if (draft) await write(key, draft);
        else await removeKey(key);
        if (closed) return;
        saved = draft;
        paint(saved);
        saving = false;
        close();
        toast(saved ? "배경을 저장했습니다." : "배경을 비웠습니다.");
      } catch (_) {
        saving = false;
        problem.textContent = "저장하지 못했습니다. 저장 공간과 브라우저 권한을 확인하세요.";
        if (!closed) render();
      }
    };
    modal.oncancel = (e) => { e.preventDefault(); close(); };
    modal.onclose = close;
    closeEditor = close;
    subBack = back;
    document.body.append(modal);
    displayDialog(modal, action);
    window.addEventListener("resize", fit);
    render();
    (draft ? view : pick).focus();
  };
  return hero;
}
