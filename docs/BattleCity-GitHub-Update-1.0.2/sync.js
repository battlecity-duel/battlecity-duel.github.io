"use strict";

const scopeDrive = "https://www.googleapis.com/auth/drive.appdata";
const oauthName = "battleCityGoogleClientId";
const validWebClient = (value) => /^[0-9]+(?:-[a-z0-9_-]+)?\.apps\.googleusercontent\.com$/i.test(value);
const siteClient = window.BATTLE_CITY_GOOGLE_CLIENT_ID || "";
let googleClientID = siteClient;
let opts = {}, token = "", expiry = 0, account = "", accountName = "";
let statusDrive, progressDrive, lastDrive, autoTimer, authTimer, waitingDrive;
let googleReady, expiryTimer;
let loginHint = "", grantId = "", restored = false, authorizing = false;
const grantStore = "driveGrant-v1";
const driveChannel = typeof BroadcastChannel === "function"
  ? new BroadcastChannel("battle-city-drive-link") : null;

// The local store is deliberately separate from documents, media and DPK.
// Store only the short-lived authorization from GIS. Never request a refresh token.
async function rememberGrant() {
  const id = uid(), owner = account, client = googleClientID, until = expiry;
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
  async function seal(label, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const additionalData = encoder.encode(JSON.stringify([client, owner, id, until, label]));
    const bytes = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData }, key, encoder.encode(value),
    );
    return { iv, bytes };
  }
  const profile = await seal("profile", JSON.stringify([loginHint, accountName]));
  const access = await seal("access", token);
  if (!connected() || account !== owner || !opts.connected) return;
  await write(grantStore, { id, owner, client, until, key, profile, access });
  grantId = id;
}
function dropAccess(id) {
  if (!id) return;
  // An old tab must never erase a newer authorization from another tab.
  return tx("local", "readwrite", (s) => {
    const request = s.get(grantStore);
    request.onsuccess = () => {
      const saved = request.result;
      if (saved?.id !== id || !saved.access) return;
      delete saved.access;
      s.put(saved, grantStore);
    };
  }).catch(() => {});
}
async function resumeGrant() {
  const saved = await read(grantStore);
  if (!saved) return;
  if (!opts.connected || !validWebClient(googleClientID) ||
      saved.client !== googleClientID || saved.owner !== await read("driveOwner")) {
    await removeKey(grantStore);
    return;
  }
  const { client, owner, id, until, key } = saved;
  async function open(label, { iv, bytes }) {
    const additionalData = encoder.encode(JSON.stringify([client, owner, id, until, label]));
    return decoder.decode(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData }, key, bytes,
    ));
  }
  const [email, name] = JSON.parse(await open("profile", saved.profile));
  loginHint = email;
  if (!saved.access) return;
  if (!Number.isFinite(until) || until <= Date.now()) return dropAccess(id);
  const access = await open("access", saved.access);
  if (until <= Date.now() || !opts.connected) return dropAccess(id);
  token = access;
  account = owner;
  accountName = name;
  expiry = until;
  grantId = id;
  restored = true;
  watchExpiry();
}
async function restoreIfLinked() {
  if (connected() || authorizing || waitingDrive || busy) return;
  try {
    await resumeGrant();
  } catch {
    invalidate();
    await removeKey(grantStore).catch(() => {});
  }
}
function watchExpiry() {
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => {
    invalidate();
    showDrive("Google 인증 시간이 지났습니다. 동기화할 때 다시 확인합니다.");
    updateDriveButtons();
  }, Math.max(0, expiry - Date.now()));
}
function clearLink() {
  clearTimeout(autoTimer);
  invalidate();
  loginHint = "";
  opts.connected = opts.auto = false;
  if (waitingDrive) waitingDrive("Google Drive 연결을 해제했습니다.");
}
if (driveChannel) driveChannel.onmessage = ({ data }) => {
  if (data !== "disconnect") return;
  clearLink();
  updateDriveButtons();
  showDrive("다른 탭에서 Google Drive 연결을 해제했습니다.");
};

function showDrive(text, n = 0) {
  if (statusDrive) statusDrive.textContent = text;
  if (progressDrive) {
    progressDrive.hidden = n === 0 || n === 100;
    progressDrive.value = n;
  }
}
function invalidate() {
  clearTimeout(expiryTimer);
  dropAccess(grantId);
  grantId = "";
  restored = false;
  token = "";
  expiry = 0;
  account = "";
  accountName = "";
}
function connected() {
  return Boolean(account && token && Date.now() < expiry);
}
function loadGoogle() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (googleReady) return googleReady;
  googleReady = new Promise((resolve, reject) => {
    const script = node("script");
    const timer = setTimeout(() => script.onerror(), 15000);
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      googleReady = null;
      reject(Error("Google 로그인 서비스를 불러올 수 없습니다. 연결을 확인하고 다시 시도하세요."));
    };
    script.onload = () => {
      clearTimeout(timer);
      if (window.google?.accounts?.oauth2) resolve();
      else script.onerror();
    };
    document.head.append(script);
  });
  return googleReady;
}
function requestToken(choose = false) {
  check(!waitingDrive && !busy, "이미 연결 또는 전송 중입니다.");
  check(validWebClient(googleClientID), "먼저 웹 클라이언트 ID를 등록하세요.");
  check(window.google?.accounts?.oauth2, "Google 로그인 서비스를 준비 중입니다.");
  return new Promise((resolve, reject) => {
    function finish(message, response) {
      if (waitingDrive !== finish) return;
      clearTimeout(authTimer);
      waitingDrive = null;
      if (message) reject(Error(message));
      else resolve(response);
    }
    waitingDrive = finish;
    authTimer = setTimeout(() => finish("로그인 시간이 지났습니다. 다시 연결하세요."), 120000);
    try {
      const oauth = window.google.accounts.oauth2;
      const client = oauth.initTokenClient({
        client_id: googleClientID,
        scope: scopeDrive,
        include_granted_scopes: false,
        callback: (r) => {
          if (!r.access_token || r.error || !oauth.hasGrantedAllScopes(r, scopeDrive)) {
            finish("배틀시티 전용 Drive 저장 권한을 승인해 주세요.");
          } else finish("", r);
        },
        error_callback: (e) => finish(e.type === "popup_closed"
          ? "로그인을 취소했습니다." : "팝업을 허용한 뒤 브라우저에서 다시 연결하세요."),
      });
      const returning = opts.connected && !choose;
      client.requestAccessToken({
        prompt: returning ? "" : "select_account",
        ...(returning && loginHint ? { login_hint: loginHint } : {}),
      });
    } catch (e) {
      finish(e.message);
    }
  });
}
async function apiCall(path, params = {}) {
  check(
    token && Date.now() < expiry,
    "Google 인증이 만료되었습니다. 계정 확인 후 동기화를 눌러 주세요.",
  );
  check(path.startsWith("drive/v3/") || path.startsWith("upload/drive/v3/"));
  let r = await fetch("https://www.googleapis.com/" + path, {
    ...params,
    headers: { ...params.headers, Authorization: "Bearer " + token },
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  if (r.status === 401) {
    invalidate();
    updateDriveButtons();
    throw Error("Google 인증이 만료되었습니다. 계정 확인 후 동기화를 눌러 주세요.");
  }
  check(
    r.ok,
    [403, 429].includes(r.status)
      ? "Drive 권한 또는 무료 사용 한도를 확인하세요. 로컬 기록은 유지됩니다."
      : "Drive 응답 오류 " + r.status,
  );
  return r;
}
async function driveUser() {
  const { user } = await (await apiCall(
    "drive/v3/about?fields=user(permissionId,displayName,emailAddress)",
  )).json();
  check(user?.permissionId, "Google 계정을 확인할 수 없습니다.");
  return { user, key: await hash("pocket:" + user.permissionId) };
}
async function authorize(choose = false) {
  if (connected()) return driveSync();
  if (authorizing || busy || waitingDrive) return;
  authorizing = true;
  updateDriveButtons();
  showDrive(opts.connected && !choose ? "Google 권한 확인 중…" : "Google 계정을 선택해 주세요.");
  try {
    const result = await requestToken(choose);
    const seconds = Number(result.expires_in);
    check(Number.isFinite(seconds) && seconds > 45, "유효한 인증 시간을 확인할 수 없습니다.");
    token = result.access_token;
    expiry = Date.now() + (seconds - 45) * 1000;
    const { user, key } = await driveUser();
    const bound = await read("driveOwner");
    check(!bound || bound === key, "기존에 연결한 Google 계정으로 다시 로그인하세요. 서로 다른 계정의 전적을 섞지 않습니다.");
    const name = user.displayName || "이 계정";
    if (!bound || !opts.connected) {
      check(confirm(name + "의 비공개 앱 폴더에 현재 기기의 대회·덱·프로필을 동기화할까요? 사진은 선택한 항목만 전송합니다."), "계정 연결을 취소했습니다.");
      await write("driveOwner", key);
      if (!bound && opts.auto === undefined) opts.auto = true;
    }
    account = key;
    accountName = name;
    loginHint = user.emailAddress || "";
    opts.connected = true;
    await write("driveOptions", opts);
    watchExpiry();
    // Private browsing and older browsers may not support storing CryptoKey objects.
    await rememberGrant().catch(() => {});
  } catch (error) {
    invalidate();
    showDrive(error.message);
    throw error;
  } finally {
    authorizing = false;
    updateDriveButtons();
  }
  await driveSync();
}
async function listing() {
  let out = [],
    page = "";
  do {
    let q = new URLSearchParams({
      spaces: "appDataFolder",
      fields: "nextPageToken,files(id,name,size,createdTime)",
      pageSize: "1000",
      q: "name contains 'DP31-' and trashed = false",
    });
    if (page) q.set("pageToken", page);
    let result = await (await apiCall("drive/v3/files?" + q)).json();
    out.push(...(result.files || []));
    page = result.nextPageToken;
  } while (page);
  return out
    .filter((f) => /^DP31-[a-f0-9-]+\.dpk$/.test(f.name))
    .sort((a, b) => b.createdTime.localeCompare(a.createdTime));
}
async function upload(text) {
  let data = new Blob([text], { type: "application/octet-stream" }),
    metadata = { name: "DP31-" + uid() + ".dpk", parents: ["appDataFolder"] };
  let init = await apiCall(
    "upload/drive/v3/files?uploadType=resumable&fields=id",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": data.type,
        "X-Upload-Content-Length": String(data.size),
      },
      body: JSON.stringify(metadata),
    },
  );
  const locationHeader = init.headers.get("Location");
  check(locationHeader, "Google Drive가 업로드 주소를 보내지 않았습니다.");
  let u = new URL(locationHeader);
  check(
    u.origin === "https://www.googleapis.com" &&
      u.pathname.startsWith("/upload/drive/v3/"),
    "Drive 업로드 주소 확인 실패",
  );
  const saved = await (await apiCall(u.pathname.slice(1) + u.search, {
        method: "PUT",
        headers: { "Content-Type": data.type },
        body: data,
      })).json();
  check(saved.id, "Drive에서 파일 저장을 확인하지 못했습니다.");
  return saved.id;
}
async function driveSync(auto = false) {
  if (busy || waitingDrive || authorizing) return;
  busy = true;
  updateDriveButtons();
  try {
    check(
      token && account && Date.now() < expiry,
      "다시 연결한 뒤 동기화하세요.",
    );
    check(account === (await read("driveOwner")), "계정이 다릅니다.");
    if (!(await read("driveOptions"))?.connected) {
      clearLink();
      throw Error("다른 화면에서 연결이 해제됐습니다.");
    }
    // Verify the account again before reading or sending any records after a reload.
    if (restored) {
      const { key } = await driveUser();
      if (key !== account) {
        invalidate();
        loginHint = "";
        throw Error("계정이 일치하지 않아 동기화를 중단했습니다. 기존 계정을 선택하세요.");
      }
      restored = false;
    }
    await reload();
    const base = new Map(docs.map(d => [d.id, d.rev]));
    showDrive("변경 목록 확인", 8);
    const projectNumber = googleClientID.split(/[.-]/)[0];
    const previousBatches = await read("driveBatches");
    let state = previousBatches?.project === projectNumber ? previousBatches : {
        seen: [],
        sent: {},
        images: "",
      },
      files = await listing(),
      seen = new Set(state.seen),
      fresh = files.filter((f) => !seen.has(f.id)),
      merged = docs,
      images = {},
      revs = new Set(),
      done = 0;
    for (let f of fresh) {
      check(+f.size <= 67108864, "64MB 초과 · DPK로 이전하세요.");
      let p = await unpack(
        await (
          await apiCall(
            "drive/v3/files/" + encodeURIComponent(f.id) + "?alt=media",
          )
        ).text(),
        true,
      );
      merged = reconcile(
        merged,
        p.docs,
        auto
          ? () => {
              throw Error("동시 수정이 있습니다. 지금 동기화를 선택하세요.");
            }
          : conflict,
      ).all;
      for (let d of p.docs) revs.add(d.rev);
      Object.assign(images, p.images);
      seen.add(f.id);
      showDrive(
        "수신 " + ++done + " / " + fresh.length,
        10 + (50 * done) / fresh.length,
      );
    }
    if (fresh.length) await snapshot();
    for (let v of Object.values(images)) await storeMedia(new Blob([un64(v)]));
    let flags = JSON.stringify([
        !!opts.deck,
        !!opts.match,
        !!opts.profile,
        !!opts.bg,
      ]),
      changed = merged.filter(
        (d) =>
          (state.sent[d.id] !== d.rev && !revs.has(d.rev)) ||
          (flags !== state.images && refs([d], opts).size),
      );
    showDrive("전송 · " + changed.length + "건", 75);
    if (changed.length) {
      let data = await pack(changed, "delta", opts);
      check(
        new Blob([data]).size <= 67108864,
        "한 번에 64MB까지 전송합니다. 사진 옵션을 줄이거나 DPK를 사용하세요.",
      );
      seen.add(await upload(data));
    }
    // Detect edits from another native activity or browser tab before committing.
    await reload();
    check(docs.length === base.size && docs.every(d => base.get(d.id) === d.rev),
      "동기화 중 다른 화면에서 전적이 변경됐습니다. 다시 동기화하세요.");
    if (fresh.length || changed.length) {
      await commit(merged.map((d) => ({ ...d, sync: "synced" })), false, base);
    }
    await write("driveBatches", {
      project: projectNumber,
      seen: [...seen],
      sent: Object.fromEntries(merged.map((d) => [d.id, d.rev])),
      images: flags,
    });
    opts.last = stamp();
    const savedOptions = await read("driveOptions");
    if (savedOptions?.connected) await write("driveOptions", { ...savedOptions, last: opts.last });
    await log(
      "Drive 완료 · 수신 " +
        fresh.length +
        "묶음 / 발신 " +
        changed.length +
        "건",
    );
    showDrive("완료 · " + opts.last + " · 대회 " + events().length + "건 / 덱 " + decks().length + "개", 100);
    if (lastDrive) lastDrive.textContent = "마지막 동기화  " + opts.last;
    const count = document.getElementById("sync-counts");
    if (count) count.textContent = "기기 저장소 · 대회 및 대전 " + events().length + "건 / 덱 " + decks().length + "개";
    if (!auto || fresh.length) toast("Drive 동기화 완료");
    if (auto && fresh.length && current === "HOME" && !subBack) navigate("HOME");
  } catch (e) {
    showDrive(e.message);
    await log("Drive 미완료 · " + e.message);
    if (!auto || current !== "SYNC") fail(e);
  } finally {
    busy = false;
    updateDriveButtons();
  }
}

function scheduleDrive() {
  clearTimeout(autoTimer);
  if (!opts.auto || !connected()) return;
  autoTimer = setTimeout(() => {
    if (busy || waitingDrive) return scheduleDrive();
    if (connected() && navigator.onLine) driveSync(true);
  }, 12000);
}
async function bootDrive() {
  opts = (await read("driveOptions")) || {};
  googleClientID = siteClient || (await read(oauthName)) || "";
  await restoreIfLinked();
  window.addEventListener("online", scheduleDrive);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (token && !connected()) {
      invalidate();
      showDrive("동기화할 때 Google 권한을 다시 확인합니다.");
      updateDriveButtons();
    }
    scheduleDrive();
  });
  scheduleDrive();
}

function setupLink(title, url) {
  const a = node("a", "setupLink", title);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function copyValue(label, value) {
  const input = node("input");
  input.value = value;
  input.readOnly = true;
  input.setAttribute("aria-label", label);
  return div("field", label, div("copyEntry", input, btn("복사", async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast(label + " 복사 완료");
    } catch {
      input.select();
      toast("선택한 내용을 복사하세요.");
    }
  })));
}
function setupGoogle() {
  const state = { id: googleClientID };
  const guide = details(
    "Google Cloud 등록 방법",
    hint("같은 프로젝트에서 아래 순서대로 설정해 주세요."),
    setupLink("1. Google Cloud 프로젝트 만들기", "https://console.cloud.google.com/projectcreate"),
    setupLink("2. Google Drive API 사용 설정", "https://console.cloud.google.com/apis/library/drive.googleapis.com"),
    setupLink("3. Google 인증 플랫폼 구성", "https://console.cloud.google.com/auth/overview"),
    hint("앱 이름은 BATTLE CITY입니다. 개인 Google 계정은 외부를 선택하고 테스트 사용자에 본인을 추가하세요. 데이터 액세스에서 앱 전용 폴더 권한을 선택하세요."),
    copyValue("요청 범위", scopeDrive),
    setupLink("4. 웹 애플리케이션 클라이언트 만들기", "https://console.cloud.google.com/auth/clients"),
    copyValue("승인된 JavaScript 원본", location.origin),
    hint("등록한 웹 클라이언트 ID를 아래에 붙여넣으세요. 보안 비밀은 필요하지 않습니다."),
    details("Android 앱과 함께 동기화하려면",
      hint("같은 프로젝트에서 Android 클라이언트를 추가하고 두 기기에서 같은 Google 계정을 사용하세요."),
      copyValue("패키지 이름", "kr.duelpocket.ocg.gallery"),
      copyValue("배틀시티 1.0 서명 SHA-1", "F5:B8:8C:28:8B:50:6F:63:33:8B:81:C7:E4:D0:C4:94:7F:B4:B1:1B")),
  );
  guide.className = "setupSteps";
  const entry = stack(guide,
    field(state, "id", "웹 클라이언트 ID", "text", undefined,
      { autocomplete:"off", spellcheck:false, placeholder:"…apps.googleusercontent.com" }),
    row(btn("이 브라우저에 적용", async () => {
      const id = state.id.trim();
      check(validWebClient(id), "웹 클라이언트 ID 형식을 확인하세요.");
      check(!opts.connected && !busy && !waitingDrive && !authorizing, "연결을 해제한 후 설정하세요.");
      await write(oauthName, id);
      googleClientID = id;
      await navigate("SYNC");
    }, "primary")),
  );
  return entry;
}
function updateDriveButtons() {
  const connect = document.getElementById("google-connect");
  if (!connect) return;
  const pending = busy || !!waitingDrive || authorizing;
  const needsGoogle = !connected() && !window.google?.accounts?.oauth2;
  connect.textContent = connected() ? "지금 동기화" : opts.connected ? "계정 확인 후 동기화" : "Google 계정 연결";
  connect.disabled = pending || needsGoogle;
  const select = $("#google-choose");
  select.hidden = connected() || !opts.connected;
  select.disabled = pending || needsGoogle;
  $("#google-disconnect").hidden = !connected() && !opts.connected;
  $("#google-disconnect").disabled = pending;
  $("#google-account").textContent = connected() ? accountName + " · 연결됨" : "";
}
async function disconnectDrive() {
  check(!busy && !waitingDrive && !authorizing, "동기화가 끝난 후 다시 시도하세요.");
  if (!confirm("이 브라우저에서 Google Drive 연결을 해제할까요? 저장한 전적과 Drive 사본은 유지됩니다.")) return;
  clearLink();
  await tx("local", "readwrite", (s) => {
    s.put(opts, "driveOptions");
    s.delete(grantStore);
  });
  driveChannel?.postMessage("disconnect");
  await navigate("SYNC");
}
async function drivePanel() {
  googleClientID = siteClient || (await read(oauthName)) || "";
  opts = (await read("driveOptions")) || {};
  // A different tab may have linked the account since this tab was opened.
  if (opts.connected) await restoreIfLinked();
  else if (token && !authorizing) clearLink();
  const heading = h("Google Drive");
  heading.prepend(div("driveMark"));
  const panel = box(heading);
  panel.classList.add("driveCard");
  if (!validWebClient(googleClientID)) {
    panel.append(hint("계정 자동 동기화를 사용하려면 웹 클라이언트 ID를 한 번 등록하세요. 아래에서 DPK 파일로도 옮길 수 있습니다."), setupGoogle());
    return panel;
  }

  if (opts.auto === undefined) opts.auto = true;
  statusDrive = hint(connected() ? "동기화 가능" : "로그인 준비 중…");
  statusDrive.setAttribute("role", "status");
  progressDrive = node("progress");
  progressDrive.max = 100;
  progressDrive.hidden = true;
  lastDrive = hint("마지막 동기화  " + (opts.last || "기록 없음"));
  const accountLine = bold(connected() ? accountName + " · 연결됨" : "");
  accountLine.id = "google-account";
  const sync = btn(connected() ? "지금 동기화" : "Google 계정 연결", authorize, "primary");
  sync.id = "google-connect";
  sync.disabled = true;
  const end = btn("연결 해제", disconnectDrive);
  const choose = btn("계정 직접 선택", () => authorize(true), "ghost");
  choose.id = "google-choose";
  choose.hidden = true;
  end.id = "google-disconnect";
  end.hidden = !connected() && !opts.connected;
  const retry = btn("다시 시도", prepare);
  retry.hidden = true;
  async function prepare() {
    retry.hidden = true;
    updateDriveButtons();
    try {
      await loadGoogle();
      if (!sync.isConnected) return;
      updateDriveButtons();
      if (!connected() && !authorizing) showDrive(opts.connected ? "연결 기록이 있습니다. 동기화할 때 Google 권한을 확인합니다." : "계정 연결 대기 중");
    } catch (error) {
      retry.hidden = false;
      if (sync.isConnected && !connected()) showDrive(error.message);
    }
  }
  async function change() {
    await write("driveOptions", opts);
    scheduleDrive();
  }
  panel.append(accountLine, statusDrive, progressDrive, row(sync, retry, choose, end), lastDrive,
    field(opts, "auto", "전적을 저장하면 자동 동기화", "checkbox", change),
    details("동기화할 사진 선택",
      ...["deck", "match", "profile", "bg"].map((k, i) =>
        field(opts, k, ["덱 사진", "경기 사진", "프로필 · 대표 카드", "배경 이미지"][i], "checkbox", change))),
    hint("연결하면 대회·덱·프로필을 앱 전용 폴더와 병합합니다. 이 브라우저에서 계정을 기억하고 인증이 유효한 동안 다시 사용합니다. 공용 기기에서는 사용 후 연결을 해제하세요. 자동 동기화는 사이트가 열려 있고 인증이 유효할 때 작동합니다. 증빙 원본과 덱 제작 프로젝트는 기기에만 저장합니다."));
  if (!siteClient) panel.append(details("클라이언트 ID 설정", setupGoogle()));
  setTimeout(prepare, 0);
  return panel;
}
