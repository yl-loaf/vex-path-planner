// Google Drive Integration for VEX Path Planner
// Enables saving, loading, and syncing projects directly to/from user's personal Google Drive.
// Works 100% client-side from GitHub Pages, Cloud Run, localhost, or any web host.

(function() {
  // Signing in anywhere on the site can save a new token, so read it fresh each time
  function savedToken() {
    const expiry = Number(localStorage.getItem("gdrive_token_expiry")) || 0;
    return expiry > Date.now() + 60000 ? localStorage.getItem("gdrive_access_token") : null;
  }

  // With forcePrompt, opens Google's window. Call that straight from a click, before any await.
  async function getDriveAccessToken(forcePrompt = false) {
    if (!forcePrompt) {
      const token = savedToken();
      if (token) return token;
      throw new Error("Google Drive isn't connected. Sign in with Google to connect it.");
    }

    localStorage.removeItem("gdrive_access_token");
    localStorage.removeItem("gdrive_token_expiry");
    const result = await window.googleSignIn({ drive: true });
    const token = savedToken();
    if (!token) throw new Error(result ? "Google didn't give access to Drive. Try again and allow it." : "Google Drive wasn't connected.");
    return token;
  }

  // For Drive buttons: asks the person to sign in only when there's no working token
  async function connect() {
    return savedToken() || getDriveAccessToken(true);
  }

  async function fetchWithAuth(url, options = {}) {
    const token = await getDriveAccessToken();
    options.headers = options.headers || {};
    options.headers.Authorization = `Bearer ${token}`;

    const res = await fetch(url, options);

    // The token expired or access was removed. This may be a background save, so don't open a
    // window here. The next press of a Drive button asks the person to sign in.
    if (res.status === 401) {
      localStorage.removeItem("gdrive_access_token");
      localStorage.removeItem("gdrive_token_expiry");
      throw new Error("Google Drive access has expired. Press the button again to reconnect.");
    }

    if (!res.ok) {
      let errDetail = res.statusText;
      try {
        const errJson = await res.json();
        if (errJson && errJson.error && errJson.error.message) {
          errDetail = errJson.error.message;
        }
      } catch (e) {}
      throw new Error(`Google Drive API (${res.status}): ${errDetail}`);
    }

    return res;
  }

  async function getOrCreateDriveFolder() {
    try {
      const searchUrl = "https://www.googleapis.com/drive/v3/files?" + new URLSearchParams({
        q: "mimeType='application/vnd.google-apps.folder' and name='VEX Path Planner' and trashed=false",
        fields: "files(id, name)"
      });

      const searchRes = await fetchWithAuth(searchUrl);
      const searchData = await searchRes.json();
      if (searchData.files && searchData.files.length > 0) {
        return searchData.files[0].id;
      }

      // Create 'VEX Path Planner' folder
      const createRes = await fetchWithAuth("https://www.googleapis.com/drive/v3/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "VEX Path Planner",
          mimeType: "application/vnd.google-apps.folder"
        })
      });

      const createData = await createRes.json();
      return createData.id;
    } catch (err) {
      if (!savedToken()) throw err; // access expired, so saving outside the folder would fail too
      console.warn("[GoogleDriveSync] Folder creation fallback to root:", err.message);
      return null; // Fall back to root folder if folder creation is restricted
    }
  }

  async function saveProjectToDrive(projectData, customFilename = null, forceNew = false) {
    const folderId = await getOrCreateDriveFolder();
    let name = customFilename || (projectData.name ? `${projectData.name}.vexproj.json` : "MyVEXProject.vexproj.json");
    const content = JSON.stringify(projectData, null, 2);

    let fileId = null;
    if (folderId && !forceNew) {
      try {
        const q = `'${folderId}' in parents and name='${name}' and trashed=false`;
        const checkUrl = "https://www.googleapis.com/drive/v3/files?" + new URLSearchParams({ q, fields: "files(id, name)" });
        const checkRes = await fetchWithAuth(checkUrl);
        const checkData = await checkRes.json();
        if (checkData.files && checkData.files.length > 0) {
          fileId = checkData.files[0].id;
        }
      } catch (e) {
        if (!savedToken()) throw e;
      }
    }

    if (fileId && !forceNew) {
      // Update existing file
      const updateUrl = `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`;
      await fetchWithAuth(updateUrl, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: content
      });

      return { fileId, name, updated: true };
    } else {
      // Create new multipart file upload
      const metadata = {
        name: name,
        mimeType: "application/json"
      };
      if (folderId) metadata.parents = [folderId];

      const boundary = "-------314159265358979323846";
      const delimiter = "\r\n--" + boundary + "\r\n";
      const close_delim = "\r\n--" + boundary + "--";

      const multipartRequestBody =
        delimiter +
        "Content-Type: application/json\r\n\r\n" +
        JSON.stringify(metadata) +
        delimiter +
        "Content-Type: application/json\r\n\r\n" +
        content +
        close_delim;

      const uploadUrl = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart";
      const uploadRes = await fetchWithAuth(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body: multipartRequestBody
      });

      const uploadData = await uploadRes.json();
      return { fileId: uploadData.id, name, updated: false };
    }
  }

  async function listDriveProjects() {
    const folderId = await getOrCreateDriveFolder();
    let q = "trashed=false and (name contains '.vexproj' or name contains '.json')";
    if (folderId) {
      q = `'${folderId}' in parents and trashed=false`;
    }

    const listUrl = "https://www.googleapis.com/drive/v3/files?" + new URLSearchParams({
      q: q,
      fields: "files(id, name, modifiedTime, size)",
      orderBy: "modifiedTime desc"
    });

    const res = await fetchWithAuth(listUrl);
    const data = await res.json();
    return data.files || [];
  }

  async function loadProjectFromDrive(fileId) {
    const downloadUrl = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
    const res = await fetchWithAuth(downloadUrl);
    const json = await res.json();
    return json;
  }

  window.GoogleDriveSync = {
    getAccessToken: getDriveAccessToken,
    connect,
    saveProject: saveProjectToDrive,
    listProjects: listDriveProjects,
    loadProject: loadProjectFromDrive
  };
})();
