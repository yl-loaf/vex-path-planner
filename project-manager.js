// project-manager.js - PROS LemLib Multi-File Project Manager, Symbol Indexer, and Compiler Engine
(function(global) {
  "use strict";

  const STORAGE_KEY_PROJECT = "lemlib_active_project";
  const STORAGE_KEY_PROJECT_DIRTY = "lemlib_project_dirty";

  const IDB_DB_NAME = "LemLibProjectDB";
  const IDB_STORE_NAME = "projects";
  const IDB_PROJECT_KEY = "active_project";

  function getApiUrl(path) {
    if (typeof window !== "undefined" && typeof window.getApiUrl === "function") {
      return window.getApiUrl(path);
    }
    const host = typeof window !== "undefined" ? window.location.hostname : "localhost";
    if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".run.app")) {
      return path;
    }
    return null;
  }

  function openProjectDB() {
    return new Promise((resolve) => {
      if (typeof indexedDB === "undefined") return resolve(null);
      try {
        const req = indexedDB.open(IDB_DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
            db.createObjectStore(IDB_STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  function idbPut(key, val) {
    return openProjectDB().then((db) => {
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE_NAME, "readwrite");
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
          const store = tx.objectStore(IDB_STORE_NAME);
          store.put(val, key);
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function idbGet(key) {
    return openProjectDB().then((db) => {
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE_NAME, "readonly");
          const store = tx.objectStore(IDB_STORE_NAME);
          const req = store.get(key);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    });
  }

  function idbDelete(key) {
    return openProjectDB().then((db) => {
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE_NAME, "readwrite");
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          const store = tx.objectStore(IDB_STORE_NAME);
          store.delete(key);
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  // Loaded from starter-projects.js
  const LIBRARY_TEMPLATES = global.StarterProjects;
  const DEFAULT_TEMPLATES = LIBRARY_TEMPLATES.lemlib;

  // Projects can keep these files somewhere other than the usual path (RW-Template uses custom/)
  const FILE_ALIASES = {
    "src/robot-config.cpp": ["src/robot-config.cpp", "robot-config.cpp", "custom/src/robot-config.cpp"],
    "include/robot-config.h": ["include/robot-config.h", "robot-config.h", "custom/include/robot-config.h"],
    "src/main.cpp": ["src/main.cpp", "main.cpp", "custom/src/user.cpp"],
  };

  // Fingerprints of the starter files older versions created. Those projects do not compile, so
  // files that still match are replaced on load. "1.24:abc" means numbers 1 and 24 were written by the app.
  const OLD_STARTER_FILES = {
    "src/autons.cpp": "lc24k7 1yp6kph cl5u45 1sxz130",
    "include/robot-config.h": "1p8l4z8 hi2l3a s4uutk o2eimb",
    "src/robot-config.cpp": "b4vveh vlqer7 1mx86ra 1sw9h45 1.24.25.27.28.29.30.31.32.33.34.35.36.37.38.39.40.41.42.43.44.45.46.47.48.49.50.51.52.53:6il7mo 10.11.12.13.14.15.19.20.21:mqgrtk 25.26.27.28.29.30.31.32.33.34:2psqx2 37.38.39.46.47.49.50.51.59.60.61:ols09g",
    "include/subsystems.hpp": "8b7701 24o57g",
    "src/subsystems.cpp": "1853m3t 1vw53h8",
    "src/main.cpp": "126dl6w e79ko5 c8s7oj sq96dq 16xi7k8 8bpsdz",
    "include/main.h": "88pler ammkp0",
    "Makefile": "1nvcdxl",
    "project.pros": "x8bdx3 1yurota",
    "include/vex.h": "1sr23pr 2ej2wg",
  };

  function fingerprint(text, ignoredNumbers = []) {
    let n = 0;
    const clean = String(text).replace(/-?\d+(?:\.\d+)?/g, (num) => (ignoredNumbers.includes(n++) ? "#" : num)).replace(/\s+/g, " ").trim();
    let hash = 5381;
    for (let i = 0; i < clean.length; i++) hash = ((hash * 33) ^ clean.charCodeAt(i)) >>> 0;
    return hash.toString(36);
  }

  function isOldStarterFile(file, text) {
    return (OLD_STARTER_FILES[file] || "").split(" ").filter(Boolean).some((entry) => {
      const [numbers, hash] = entry.includes(":") ? entry.split(":") : ["", entry];
      return fingerprint(text, numbers ? numbers.split(".").map(Number) : []) === hash;
    });
  }

  const STARTER_NAMES = {
    lemlib: "Override_LemLib_Bot",
    ez_template: "Override_EZ_Bot",
    rw_template: "Override_RW_Bot",
    jar_template: "Override_JAR_Bot",
  };

  function normalizeLibId(raw) {
    if (typeof window !== "undefined" && window.CppTranslator && typeof window.CppTranslator.normalizeLibraryId === "function") {
      return window.CppTranslator.normalizeLibraryId(raw);
    }
    const v = String(raw || "lemlib").trim().toLowerCase();
    if (v === "ez" || v === "ez-template" || v === "ez_template") return "ez_template";
    if (v === "rw" || v === "rw-template" || v === "rw_template") return "rw_template";
    if (v === "jar" || v === "jar-template" || v === "jar_template") return "jar_template";
    return "lemlib";
  }

  class ProjectManager {
    constructor() {
      this.project = null;
      this.isDirty = false;
      this.changedFiles = new Set();
      this.lastSavedFileHashes = new Map();
      this.listeners = [];
      this.versions = {};
      this._activeVersionFile = "src/autons.cpp";
      this._selectedVersionId = null;
      this._versionDiffActive = false;
      this.loadProject();
      this.readyPromise = this.initAsyncStorage();
      this.initVersionHistory();
    }

    async whenReady() {
      if (this.readyPromise) {
        await this.readyPromise;
      }
      return this.project;
    }

    recordSavedBaseline() {
      if (!this.project || !this.project.files) return;
      this.lastSavedFileHashes.clear();
      for (const [filename, content] of Object.entries(this.project.files)) {
        this.lastSavedFileHashes.set(filename, typeof content === "string" ? content : "");
      }
      this.changedFiles.clear();
    }

    async initAsyncStorage() {
      try {
        const idbProj = await idbGet(IDB_PROJECT_KEY);
        if (idbProj && idbProj.files && Object.keys(idbProj.files).length > 0) {
          const currentTimestamp = this.project?.updatedAt || 0;
          const idbTimestamp = idbProj.updatedAt || 0;
          // If IDB has a valid project and either we don't have one or IDB is strictly fresher
          // or current in-memory project was just a placeholder (_idb) or missing files
          const needsLoad = !this.project ||
            this.project._idb ||
            !this.project.files ||
            Object.keys(this.project.files).length === 0 ||
            (idbProj.importedProject && !this.project.importedProject && !this.isDirty) ||
            (idbTimestamp > currentTimestamp && !this.isDirty);

          if (needsLoad) {
            this.project = idbProj;
            this.isDirty = localStorage.getItem(STORAGE_KEY_PROJECT_DIRTY) === "true";
            this.recordSavedBaseline();
            this.indexVariables();
            this.notifyListeners("load");
          }
        } else if (this.project && !this.project._idb && !this.project.isDefault) {
          // Sync existing non-default project into IDB
          await idbPut(IDB_PROJECT_KEY, this.project);
        }
      } catch (err) {
        console.warn("Async storage sync warning:", err);
      }
      try { this.replaceOldStarterFiles(); } catch (err) { console.warn("Could not update the starter files:", err); }
      return this.project;
    }

    getTemplatesForLibrary(libId) {
      const id = normalizeLibId(libId);
      return LIBRARY_TEMPLATES[id] || DEFAULT_TEMPLATES;
    }

    // True when the file is a starter file nobody has edited (the app's own writes do not count as edits)
    isStarterFile(file, text = this.project?.files?.[file]) {
      if (typeof text !== "string") return false;
      if (this.project?.starterFiles?.[file] === fingerprint(text)) return true;
      if (Object.values(LIBRARY_TEMPLATES).some((tpl) => tpl[file] !== undefined && fingerprint(tpl[file]) === fingerprint(text))) return true;
      return isOldStarterFile(file, text);
    }

    // Writes a file on the app's behalf, so an untouched starter file still counts as untouched
    _setGeneratedFile(file, text) {
      const untouched = this.isStarterFile(file);
      this.setFile(file, text);
      if (untouched) (this.project.starterFiles ||= {})[file] = fingerprint(text);
    }

    // True when only the routines differ from a starter, so the other files can be swapped safely
    hasOnlyStarterFiles() {
      if (!this.project || this.project.importedProject || this.project._idb) return false;
      return Object.keys(this.project.files || {}).every((f) => f === "src/autons.cpp" || this.isStarterFile(f));
    }

    _routinesBelongToPlanner() {
      return this.isStarterFile("src/autons.cpp") || (this.project?.lastAutonEditor === "blocks" && !this.project.rawCppPreserved);
    }

    _plannerPaths() {
      try { return JSON.parse(localStorage.getItem("vex-lemlib-path-v1") || "{}").paths || []; } catch (_) { return []; }
    }

    // Routines typed by hand must not be overwritten by the planner. Other files never are, so they do not matter here.
    markHandEdited(file) {
      if (!this.project || (file !== "src/autons.cpp" && file !== this.project.autonSourceFile)) return;
      this.project.lastAutonEditor = "ide";
      this.project.rawCppPreserved = true;
    }

    // Changes library. Swaps the starter files too, unless the user has edited them.
    // Returns { library, swapped }.
    switchLibrary(libId) {
      if (!this.project) this.initDefaultProject();
      const norm = normalizeLibId(libId);
      const isPristine = this.isDefaultProject();
      const canSwap = isPristine || (this.hasOnlyStarterFiles() && this._routinesBelongToPlanner());
      const fits = Object.keys(this.getTemplatesForLibrary(norm)).every((f) => this.project.files?.[f] !== undefined);
      if (norm === this.getProjectLibrary() && fits) return { library: this.setProjectLibrary(norm), swapped: canSwap };
      if (!canSwap) return { library: this.setProjectLibrary(norm), swapped: false };
      this._applyStarter(norm, isPristine ? [] : this._plannerPaths());
      return { library: norm, swapped: true };
    }

    // Swaps in a library's starter files, keeping ports and robot size. PID gains only carry over within a library.
    _applyStarter(lib, paths) {
      const sameLibrary = lib === this.getProjectLibrary();
      const settings = this.readRobotConfigCpp();
      const plannerGains = { lateralKp: 8, lateralKi: 0, lateralKd: 30, angularKp: 2, angularKi: 0, angularKd: 10 };
      Object.keys(settings).forEach((k) => {
        const isGain = /^(lateral|angular)K/.test(k);
        if (isGain && (!sameLibrary || settings[k] === plannerGains[k])) delete settings[k];
      });
      this.setProjectLibrary(lib, { applyTemplate: true });
      if (Object.keys(settings).length) this.updateRobotConfigCpp(settings);
      if (paths.length) {
        this.updateAutonCppFromPlanner(paths, "  ", { mode: "replace", force: true });
        this.project.lastAutonEditor = "blocks";
        this.project.rawCppPreserved = false;
      }
      this.saveLocal(true);
    }

    // Projects saved by older versions carry starter files that never compiled. Replace the ones nobody edited.
    replaceOldStarterFiles() {
      const files = this.project?.files;
      if (!files || !Object.keys(files).some((f) => f !== "src/autons.cpp" && isOldStarterFile(f, files[f]))) return false;
      if (!this.hasOnlyStarterFiles()) return false;
      const isPristine = this.isDefaultProject();
      const routines = files["src/autons.cpp"];
      const keepRoutines = !this._routinesBelongToPlanner();
      this._applyStarter(this.getProjectLibrary(), isPristine || keepRoutines ? [] : this._plannerPaths());
      if (keepRoutines) {
        this.setFile("src/autons.cpp", routines);
        this.project.lastAutonEditor = "ide";
      } else if (isPristine) {
        this.project.isDefault = true;
      }
      this.indexVariables();
      this.saveLocal(true);
      this.notifyListeners("load");
      return true;
    }

    // Old starter files that stayed because the project was edited: they will not compile
    listOldStarterFiles() {
      return Object.entries(this.project?.files || {}).filter(([f, text]) => f !== "src/autons.cpp" && isOldStarterFile(f, text)).map(([f]) => f);
    }

    getProjectLibrary() {
      if (this.project && this.project.library) {
        return normalizeLibId(this.project.library);
      }
      if (this.project && this.project.files && typeof window !== "undefined" && window.CppTranslator && typeof window.CppTranslator.detectLibraryFromCode === "function") {
        const combined = (this.project.files["src/autons.cpp"] || "") + "\n" + (this.project.files["src/robot-config.cpp"] || "") + "\n" + (this.project.files["src/main.cpp"] || "");
        if (combined.trim()) {
          return normalizeLibId(window.CppTranslator.detectLibraryFromCode(combined));
        }
      }
      try {
        const saved = localStorage.getItem("vex_active_library");
        if (saved) return normalizeLibId(saved);
      } catch (_) {}
      return "lemlib";
    }

    setProjectLibrary(libId, options = {}) {
      if (!this.project) this.initDefaultProject();
      const norm = normalizeLibId(libId);
      this.project.library = norm;
      try {
        localStorage.setItem("vex_active_library", norm);
      } catch (_) {}

      if (Object.values(STARTER_NAMES).includes(this.project.name)) this.project.name = STARTER_NAMES[norm];

      if (options.applyTemplate) {
        const tpl = this.getTemplatesForLibrary(norm);
        const includeAutons = options.replaceAutons !== false;
        Object.keys(this.project.files || {}).forEach((existingFile) => {
          if (existingFile !== "src/autons.cpp" && tpl[existingFile] === undefined) {
            // Preserve user custom files unless they are old template config files being swapped
            if (["include/main.h", "include/vex.h", "include/autons.h", "project.pros", "Makefile", "README.md", "include/subsystems.hpp", "src/subsystems.cpp",
              "src/main.cpp", "src/robot-config.cpp", "include/robot-config.h", "custom/src/user.cpp", "custom/src/robot-config.cpp", "custom/include/robot-config.h"].includes(existingFile)) {
              delete this.project.files[existingFile];
            }
          }
        });
        for (const [fPath, fContent] of Object.entries(tpl)) {
          if (fPath === "src/autons.cpp" && !includeAutons) continue;
          if (this.project.files[fPath]) {
            this.createVersionSnapshot(fPath, "before_blocks_sync", `Backup before switching template to ${norm}`);
          }
          this.project.files[fPath] = fContent;
        }
        if (!includeAutons) {
          this.project.files["src/autons.cpp"] = this.project.files["src/autons.cpp"] || tpl["src/autons.cpp"];
        }
      }

      this.project.updatedAt = Date.now();
      this.indexVariables();
      this.saveLocal(true);
      this.notifyListeners("library_changed");
      return norm;
    }

    // Load active project from LocalStorage or initialize default
    loadProject() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY_PROJECT);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed._idb) {
            // Full project is in IndexedDB; initAsyncStorage will populate it
            if (!this.project) {
              const lib = normalizeLibId(parsed.library || "lemlib");
              this.project = {
                name: parsed.name || "Override_LemLib_Bot",
                library: lib,
                version: parsed.version || "1.0.0",
                target: "v5",
                kernel: "4.1.0",
                lemlibVersion: "0.5.6",
                createdAt: parsed.updatedAt || Date.now(),
                updatedAt: parsed.updatedAt || Date.now(),
                files: { ...this.getTemplatesForLibrary(lib) },
                activeAuton: parsed.activeAuton || "red_rush_auton",
                cloudSynced: Boolean(parsed.cloudSynced),
                isDefault: parsed.isDefault === true ? true : false,
                importedProject: Boolean(parsed.importedProject),
                lastAutonEditor: parsed.lastAutonEditor || "ide",
                rawCppPreserved: parsed.rawCppPreserved !== undefined ? Boolean(parsed.rawCppPreserved) : Boolean(parsed.importedProject),
                subprojectFolder: parsed.subprojectFolder || "",
                autonSourceFile: parsed.autonSourceFile || "",
                autonSelector: parsed.autonSelector || null,
                _idb: true
              };
            }
          } else {
            this.project = parsed;
            if (!this.project.library) {
              this.project.library = this.getProjectLibrary();
            }
            if (!this.project.files || Object.keys(this.project.files).length === 0) {
              this.project.files = { ...this.getTemplatesForLibrary(this.project.library) };
            }
          }
        } else {
          this.initDefaultProject();
        }
      } catch (e) {
        console.error("Failed to load project from storage:", e);
        this.initDefaultProject();
      }

      this.isDirty = localStorage.getItem(STORAGE_KEY_PROJECT_DIRTY) === "true";
      this.recordSavedBaseline();
      this.indexVariables();
      return this.project;
    }

    initDefaultProject(name = null, library = null) {
      let activeLib = library;
      if (!activeLib) {
        try { activeLib = localStorage.getItem("vex_active_library") || "lemlib"; } catch (_) { activeLib = "lemlib"; }
      }
      activeLib = normalizeLibId(activeLib);
      this.project = {
        name: name || STARTER_NAMES[activeLib],
        library: activeLib,
        version: "1.0.0",
        target: "v5",
        kernel: "4.1.0",
        lemlibVersion: "0.5.6",
        createdAt: 0,
        updatedAt: 0,
        files: { ...this.getTemplatesForLibrary(activeLib) },
        activeAuton: "red_rush_auton",
        cloudSynced: false,
        isDefault: true,
      };
      this.saveLocal();
      this.recordSavedBaseline();
    }

    isDefaultProject() {
      if (!this.project) return true;
      if (this.project.isDefault === true) return true;
      if ((Number(this.project.updatedAt) || 0) === 0) return true;
      const files = this.project.files || {};
      const keys = Object.keys(files);
      const activeTpl = this.getTemplatesForLibrary(this.getProjectLibrary());
      const defaultKeys = Object.keys(activeTpl);
      if (keys.length === 0) return true;
      if (keys.length === defaultKeys.length) {
        const isExactTemplates = defaultKeys.every(k => files[k] !== undefined && files[k] === activeTpl[k]);
        if (isExactTemplates) return true;
      }
      return false;
    }

    cleanFilesForFirestore(files) {
      if (!files || typeof files !== "object") return {};
      const clean = {};
      const IGNORED_PATH_PREFIXES = [
        ".cache/",
        ".clangd/",
        ".vscode/",
        ".git/",
        "bin/",
        "build/",
        "firmware/",
        "dist/",
        "node_modules/"
      ];
      const IGNORED_EXTENSIONS = [
        ".idx", ".bin", ".elf", ".o", ".a", ".d", ".map", ".gch", ".pch",
        ".so", ".dylib", ".dll", ".exe", ".zip", ".tar", ".gz", ".7z", ".iso"
      ];

      for (const [rawPath, content] of Object.entries(files)) {
        if (!rawPath || typeof content !== "string") continue;
        const normPath = rawPath.replace(/\\/g, "/");

        // Check ignored prefixes
        const isIgnoredPrefix = IGNORED_PATH_PREFIXES.some(prefix => normPath.startsWith(prefix) || normPath.includes("/" + prefix));
        if (isIgnoredPrefix) {
          console.log(`[ProjectManager] Skipping cache/build artifact for cloud sync: ${normPath}`);
          continue;
        }

        // Check ignored extensions
        const lowerPath = normPath.toLowerCase();
        const isIgnoredExt = IGNORED_EXTENSIONS.some(ext => lowerPath.endsWith(ext));
        if (isIgnoredExt) {
          console.log(`[ProjectManager] Skipping binary/indexer file for cloud sync: ${normPath}`);
          continue;
        }

        // Skip binary content if present
        if (content.indexOf("\0") !== -1) {
          console.warn(`[ProjectManager] Skipping binary null-byte file for cloud sync: ${normPath}`);
          continue;
        }
        // Skip single files larger than 1.5MB
        if (content.length > 1.5 * 1024 * 1024) {
          console.warn(`[ProjectManager] Skipping oversized file for cloud sync: ${normPath} (${content.length} bytes)`);
          continue;
        }
        clean[normPath] = content;
      }
      return clean;
    }

    wipeProject() {
      try {
        localStorage.removeItem(STORAGE_KEY_PROJECT);
        localStorage.removeItem(STORAGE_KEY_PROJECT_DIRTY);
      } catch (e) {
        console.error("Wipe storage error:", e);
      }
      this.project = null;
      this.isDirty = false;
      this.changedFiles.clear();
      this.lastSavedFileHashes.clear();
      this.versions = {};
      try {
        idbDelete("file_versions_history").catch(() => {});
      } catch (_) {}
      const delPromise = idbDelete(IDB_PROJECT_KEY).catch((e) => {
        console.warn("IndexedDB wipe warning:", e);
      });
      this.notifyListeners("wipe");
      return delPromise;
    }

    // The files to build from. An imported project whose routines live elsewhere also has a working
    // copy at src/autons.cpp; exporting both would define every routine twice.
    getExportFiles() {
      const files = { ...(this.project?.files || {}) };
      const source = this.project?.autonSourceFile;
      if (source && source !== "src/autons.cpp" && files[source] !== undefined && files["src/autons.cpp"] !== undefined) {
        files[source] = files["src/autons.cpp"];
        delete files["src/autons.cpp"];
      }
      return files;
    }

    async exportProjectZip() {
      if (!this.project) return;
      const projName = this.project.name || "Override_LemLib_Bot";

      if (typeof JSZip !== "undefined") {
        try {
          const zip = new JSZip();
          const folder = zip.folder(projName);
          const files = this.getExportFiles();
          for (const [filename, content] of Object.entries(files)) {
            folder.file(filename, content);
          }
          const blob = await zip.generateAsync({ type: "blob" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${projName}.zip`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          return;
        } catch (e) {
          console.warn("JSZip export failed, falling back to JSON export:", e);
        }
      }
      this.exportProjectJson();
    }

    getProjectSizeBytes() {
      if (!this.project) return 0;
      let bytes = 0;
      if (this.project.files) {
        for (const [name, content] of Object.entries(this.project.files)) {
          bytes += (name.length + 4);
          if (typeof content === "string") {
            bytes += (typeof Blob !== "undefined" ? new Blob([content]).size : content.length * 2);
          }
        }
      }
      return Math.max(bytes, 512);
    }

    getChangedSizeBytes() {
      if (!this.project || !this.project.files) return 0;
      if (!this.changedFiles || this.changedFiles.size === 0) {
        return this.isDirty ? 512 : 0;
      }
      let bytes = 0;
      for (const filename of this.changedFiles) {
        const content = this.project.files[filename] || "";
        bytes += (filename.length + 4);
        if (typeof content === "string") {
          bytes += (typeof Blob !== "undefined" ? new Blob([content]).size : content.length * 2);
        }
      }
      return Math.max(bytes, 512);
    }

    formatBytes(bytes) {
      if (!bytes || bytes <= 0) return "0 B";
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    formatSavingProgress(savedBytes, totalBytes) {
      if (!totalBytes || totalBytes <= 0) {
        if (!savedBytes || savedBytes <= 0) {
          return "0.00MB/0.00MB(100%)";
        }
        totalBytes = savedBytes;
      }
      const safeTotal = Math.max(savedBytes, totalBytes);
      let curMB = (savedBytes / (1024 * 1024)).toFixed(2);
      let totMB = (safeTotal / (1024 * 1024)).toFixed(2);

      // Ensure that small files/edits under 10KB don't display 0.00MB/0.00MB
      if (totMB === "0.00") {
        totMB = "0.01";
      }
      let pct = Math.round((savedBytes / safeTotal) * 100);
      if (savedBytes > 0 && pct === 0) {
        pct = 1; // Never display 0% once bytes have been saved
      }
      if (pct >= 100 || savedBytes >= safeTotal) {
        curMB = totMB;
        pct = 100;
      }
      return `${curMB}MB/${totMB}MB(${pct}%)`;
    }

    // Save ONLY the modified/changed files (Delta Saving)
    async saveChangesOnly(onProgress = null, skipIndex = false) {
      if (!this.project) return 0;

      const hasUnsaved = this.isDirty || (this.changedFiles && this.changedFiles.size > 0);
      const totalBytes = this.getChangedSizeBytes() || (hasUnsaved ? 512 : 0);

      if (totalBytes === 0 && !hasUnsaved) {
        if (typeof onProgress === "function") {
          onProgress(0, 0, this.formatSavingProgress(0, 0));
        }
        return 0;
      }

      this.project.updatedAt = Date.now();

      const emit = (curr) => {
        const clamped = Math.min(curr, totalBytes);
        if (typeof onProgress === "function") {
          try {
            onProgress(clamped, totalBytes, this.formatSavingProgress(clamped, totalBytes));
          } catch (e) {
            console.error("Save changes progress error:", e);
          }
        }
      };

      // Always begin with non-zero progress (never stuck at 0%)
      emit(Math.max(1, Math.round(totalBytes * 0.25)));

      // 1. Asynchronously persist project to IndexedDB
      await idbPut(IDB_PROJECT_KEY, this.project);
      emit(Math.round(totalBytes * 0.65));

      // 2. Mirror to localStorage
      try {
        localStorage.setItem(STORAGE_KEY_PROJECT, JSON.stringify(this.project));
        localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
      } catch (e) {
        try {
          localStorage.setItem(STORAGE_KEY_PROJECT, JSON.stringify({
            _idb: true,
            name: this.project.name || "Override_LemLib_Bot",
            library: this.project.library || "lemlib",
            version: this.project.version || "1.0.0",
            updatedAt: this.project.updatedAt,
            activeAuton: this.project.activeAuton || "red_rush_auton",
            cloudSynced: Boolean(this.project.cloudSynced),
            isDefault: Boolean(this.project.isDefault),
            importedProject: Boolean(this.project.importedProject),
            lastAutonEditor: this.project.lastAutonEditor || "ide",
            rawCppPreserved: Boolean(this.project.rawCppPreserved),
            subprojectFolder: this.project.subprojectFolder || "",
            autonSourceFile: this.project.autonSourceFile || "",
            autonSelector: this.project.autonSelector || null,
            fileCount: Object.keys(this.project.files || {}).length
          }));
          localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
        } catch (innerErr) {}
      }
      emit(Math.round(totalBytes * 0.90));

      if (!skipIndex) {
        this.indexVariables();
      }

      // Changes have been safely committed
      this.changedFiles.clear();
      this.isDirty = false;
      this.recordSavedBaseline();

      emit(totalBytes);
      this.notifyListeners("save");
      return totalBytes;
    }

    async saveWithProgress(onProgress, skipIndex = false) {
      if (!this.project) return 0;
      const totalBytes = this.getProjectSizeBytes();
      this.project.updatedAt = Date.now();

      const emit = (curr) => {
        const clamped = Math.min(curr, totalBytes);
        if (typeof onProgress === "function") {
          try {
            onProgress(clamped, totalBytes, this.formatSavingProgress(clamped, totalBytes));
          } catch (e) {
            console.error("Save progress handler error:", e);
          }
        }
      };

      emit(Math.max(1, Math.round(totalBytes * 0.20)));

      // 1. Asynchronously persist full project to IndexedDB (multi-gigabyte capacity, never hits 5MB quota)
      await idbPut(IDB_PROJECT_KEY, this.project);
      emit(Math.round(totalBytes * 0.60));

      // 2. Attempt to mirror to localStorage for instantaneous fast boot
      try {
        localStorage.setItem(STORAGE_KEY_PROJECT, JSON.stringify(this.project));
        localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
      } catch (e) {
        try {
          localStorage.setItem(STORAGE_KEY_PROJECT, JSON.stringify({
            _idb: true,
            name: this.project.name || "Override_LemLib_Bot",
            library: this.project.library || "lemlib",
            version: this.project.version || "1.0.0",
            updatedAt: this.project.updatedAt,
            activeAuton: this.project.activeAuton || "red_rush_auton",
            cloudSynced: Boolean(this.project.cloudSynced),
            isDefault: Boolean(this.project.isDefault),
            importedProject: Boolean(this.project.importedProject),
            lastAutonEditor: this.project.lastAutonEditor || "ide",
            rawCppPreserved: Boolean(this.project.rawCppPreserved),
            subprojectFolder: this.project.subprojectFolder || "",
            autonSourceFile: this.project.autonSourceFile || "",
            autonSelector: this.project.autonSelector || null,
            fileCount: Object.keys(this.project.files || {}).length
          }));
          localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
        } catch (innerErr) {
          try {
            localStorage.removeItem(STORAGE_KEY_PROJECT);
            localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
          } catch (ign) {}
        }
      }
      emit(Math.round(totalBytes * 0.88));

      if (!skipIndex) {
        this.indexVariables();
      }

      this.changedFiles.clear();
      this.isDirty = false;
      this.recordSavedBaseline();

      emit(totalBytes);
      this.notifyListeners("save");
      return totalBytes;
    }

    async saveLocal(skipIndex = false, onProgress = null) {
      if (!this.project) return;
      if (typeof onProgress === "function") {
        return this.saveChangesOnly(onProgress, skipIndex);
      }
      this.project.updatedAt = Date.now();

      // 1. Asynchronously persist full project to IndexedDB and await
      await idbPut(IDB_PROJECT_KEY, this.project);

      // 2. Mirror to localStorage
      try {
        localStorage.setItem(STORAGE_KEY_PROJECT, JSON.stringify(this.project));
        localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
      } catch (e) {
        try {
          localStorage.setItem(STORAGE_KEY_PROJECT, JSON.stringify({
            _idb: true,
            name: this.project.name || "Override_LemLib_Bot",
            library: this.project.library || "lemlib",
            version: this.project.version || "1.0.0",
            updatedAt: this.project.updatedAt,
            activeAuton: this.project.activeAuton || "red_rush_auton",
            cloudSynced: Boolean(this.project.cloudSynced),
            isDefault: Boolean(this.project.isDefault),
            importedProject: Boolean(this.project.importedProject),
            lastAutonEditor: this.project.lastAutonEditor || "ide",
            rawCppPreserved: Boolean(this.project.rawCppPreserved),
            subprojectFolder: this.project.subprojectFolder || "",
            autonSourceFile: this.project.autonSourceFile || "",
            autonSelector: this.project.autonSelector || null,
            fileCount: Object.keys(this.project.files || {}).length
          }));
          localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
        } catch (innerErr) {
          try {
            localStorage.removeItem(STORAGE_KEY_PROJECT);
            localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, "false");
          } catch (ign) {}
        }
      }
      if (!skipIndex) {
        this.indexVariables();
      }
      this.changedFiles.clear();
      this.isDirty = false;
      this.recordSavedBaseline();
      this.notifyListeners("save");

      // Background Google Drive Autosave
      this.scheduleGoogleDriveAutosave();
    }

    scheduleGoogleDriveAutosave() {
      if (typeof window === "undefined" || !window.GoogleDriveSync) return;
      // CRITICAL: Only autosave if user has actually made edits AND project is not the untouched default!
      if (!this.project || this.project.isDefault || !this._hasUserEdited) {
        return;
      }

      if (this._gdriveDebounceTimer) clearTimeout(this._gdriveDebounceTimer);
      this._gdriveDebounceTimer = setTimeout(async () => {
        try {
          if (this.project && !this.project.isDefault && this._hasUserEdited && window.GoogleDriveSync) {
            await window.GoogleDriveSync.saveProject(this.project);
            console.log(`[GoogleDriveAutosave] Auto-synced user project '${this.project.name}' to Google Drive.`);
          }
        } catch (e) {
          console.warn("[GoogleDriveAutosave] Background sync notice:", e.message);
        }
      }, 1500);
    }

    markDirty(dirty = true) {
      this.isDirty = dirty;
      if (dirty) {
        this._hasUserEdited = true;
        if (this.project) {
          this.project.isDefault = false;
        }
      }
      try {
        localStorage.setItem(STORAGE_KEY_PROJECT_DIRTY, dirty ? "true" : "false");
      } catch (e) {}
      this.notifyListeners("dirty");
    }

    // Detect active robotics library from a multi-file map + directory layout
    detectLibraryForFiles(filesMap) {
      if (!filesMap || typeof filesMap !== "object") return "lemlib";
      const paths = Object.keys(filesMap);
      const lowerPaths = paths.map((p) => p.toLowerCase());

      // 1. Prioritize user auton / main / robot-config code over vendor headers
      const priorityCode = paths
        .filter((p) => {
          const lp = p.toLowerCase();
          if (lp.includes("lemlib/") || lp.includes("ez-template/") || lp.includes("jar-template/") || lp.includes("pros/") || lp.includes("okapi/")) {
            return false;
          }
          return lp.endsWith(".cpp") || lp.endsWith(".c") || lp.endsWith(".h") || lp.endsWith(".hpp");
        })
        .map((p) => filesMap[p] || "")
        .join("\n");

      const checkCode = priorityCode.trim()
        ? priorityCode
        : Object.values(filesMap).filter((v) => typeof v === "string").join("\n");

      // Strong structural hints (VEXcode / PROS templates)
      if (lowerPaths.some((p) => p.includes("auton-selector") || p.includes("auton_selector"))) {
        if (/\b(?:setOdom|moveToPoint|turnToAngle|boomerang|driveTo|swing)\s*\(/.test(checkCode) || lowerPaths.some((p) => p.endsWith("vex.h"))) {
          return "rw_template";
        }
      }

      if (typeof window !== "undefined" && window.CppTranslator && typeof window.CppTranslator.detectLibraryFromCode === "function") {
        const detected = window.CppTranslator.detectLibraryFromCode(checkCode);
        if (detected && detected !== "lemlib") return normalizeLibId(detected);
        if (/\blemlib\b|chassis\.(?:moveToPoint|moveToPose|turnToHeading|turnToPoint|setPose)/i.test(checkCode)) {
          return "lemlib";
        }
      }

      if (/\b(?:pid_odom_set|pid_drive_set|pid_turn_set|pid_swing_set|odom_xyt_set|ez::)\b/.test(checkCode) ||
          lowerPaths.some((p) => p.includes("ez-template"))) {
        return "ez_template";
      }
      if (/\b(?:drive_to_point|drive_to_pose|drive_distance|turn_to_angle|set_coordinates)\b/.test(checkCode) ||
          lowerPaths.some((p) => p.includes("jar-template"))) {
        return "jar_template";
      }
      if (/\b(?:setOdom|turnToAngle|boomerang|driveChassis|stopChassis)\b/.test(checkCode) ||
          (/\bmoveToPoint\s*\([^)]*,\s*[-+]?1\s*,/.test(checkCode) && /\b(?:wait|vex::wait|task::sleep)\s*\(/.test(checkCode))) {
        return "rw_template";
      }
      if (lowerPaths.some((p) => p.includes("lemlib"))) return "lemlib";
      return "lemlib";
    }

    // Score & rank candidate autonomous C++ files inside a folder (strictly deprioritizing selector/UI helpers)
    rankAutonCandidates(filesMap) {
      if (!filesMap || typeof filesMap !== "object") return [];
      const scored = [];
      for (const [path, content] of Object.entries(filesMap)) {
        if (typeof content !== "string" || !content.trim()) continue;
        const lp = path.toLowerCase().replace(/\\/g, "/");
        if (!lp.endsWith(".cpp") && !lp.endsWith(".c") && !lp.endsWith(".cc")) continue;
        if (lp.includes("/lemlib/") || lp.includes("/ez-template/") || lp.includes("/jar-template/") || lp.includes("/pros/")) continue;

        const base = lp.split("/").pop();
        let score = 0;

        if (lp === "src/autons.cpp" || lp === "autons.cpp") score += 1200;
        else if (lp === "src/autonomous.cpp" || lp === "autonomous.cpp") score += 1050;
        else if (lp === "src/auton.cpp" || lp === "auton.cpp") score += 950;
        else if (/(?:^|\/)(?:src\/)?(?:autons|autonomous|routes)\/[^/]+\.cpp$/.test(lp)) score += 700;
        else if (/auton/.test(base)) score += 300;
        else if (lp === "src/main.cpp" || lp === "main.cpp") score += 120;

        // Strictly deprioritize selector, PID/Odom engine, and hardware config files
        if (/selector|config|odom|pid|drive|chassis|subsystem|intake|lift|arm|clamp|gui|screen|display|lvgl|util|helper|menu|pre_auton/.test(base)) {
          score -= 1100;
        }

        // Content signals
        const hasMotion = /\b(?:moveToPoint|moveToPose|turnToHeading|turnToPoint|swingToHeading|swingToPoint|boomerang|setPose|setOdom|turnToAngle|driveTo|pid_odom_set|pid_drive_set|pid_turn_set|odom_xyt_set|drive_to_point|drive_to_pose|drive_distance|set_coordinates)\s*\(/.test(content);
        const fnCount = (content.match(/\bvoid\s+[a-zA-Z0-9_]+\s*\(\s*(?:void)?\s*\)\s*\{/g) || []).length;
        if (hasMotion) score += 450;
        if (fnCount > 0) score += Math.min(200, fnCount * 40);

        scored.push({
          path,
          score,
          hasMotion,
          fnCount,
          isSelectorFile: /selector/.test(base),
          size: content.length
        });
      }

      scored.sort((a, b) => b.score - a.score || b.fnCount - a.fnCount || a.path.length - b.path.length);
      return scored;
    }

    // Detect RW-Template / EZ-Template / switch-based Auton Selector metadata
    detectAutonSelectorInfo(filesMap) {
      const files = filesMap || (this.project && this.project.files) || {};
      const entries = Object.entries(files);
      let selectorFile = null;
      let selectorType = null;
      const routes = [];
      const seenNames = new Set();

      const addRoute = (label, fnName, index, file) => {
        const key = (fnName || label || "").toLowerCase();
        if (!key || seenNames.has(key)) return;
        seenNames.add(key);
        routes.push({ label: label || fnName, fnName: fnName || label, index, file });
      };

      const extractBalancedSwitchBody = (src, openBraceIdx) => {
        let depth = 0;
        let i = openBraceIdx;
        let inStr = false;
        let strChar = "";
        let inLineComment = false;
        let inBlockComment = false;
        while (i < src.length) {
          const ch = src[i];
          const nx = src[i + 1];
          if (inLineComment) {
            if (ch === "\n") inLineComment = false;
            i++; continue;
          }
          if (inBlockComment) {
            if (ch === "*" && nx === "/") { inBlockComment = false; i += 2; continue; }
            i++; continue;
          }
          if (inStr) {
            if (ch === "\\") { i += 2; continue; }
            if (ch === strChar) inStr = false;
            i++; continue;
          }
          if (ch === "/" && nx === "/") { inLineComment = true; i += 2; continue; }
          if (ch === "/" && nx === "*") { inBlockComment = true; i += 2; continue; }
          if (ch === "\"" || ch === "'") { inStr = true; strChar = ch; i++; continue; }
          if (ch === "{") depth++;
          else if (ch === "}") {
            depth--;
            if (depth === 0) return src.slice(openBraceIdx + 1, i);
          }
          i++;
        }
        return src.slice(openBraceIdx + 1);
      };

      // 1. Check dedicated selector files first (RW-Template auton-selector.cpp/.h, EZ auton_selector)
      for (const [path, content] of entries) {
        if (typeof content !== "string") continue;
        const lp = path.toLowerCase();
        if (lp.includes("auton-selector") || lp.includes("auton_selector") || lp.endsWith("/selector.cpp") || lp === "selector.cpp") {
          selectorFile = path;
          selectorType = "rw_selector";
        }
      }

      for (const [path, content] of entries) {
        if (typeof content !== "string" || !content.trim()) continue;
        const lp = path.toLowerCase();
        if (!lp.endsWith(".cpp") && !lp.endsWith(".c") && !lp.endsWith(".h") && !lp.endsWith(".hpp")) continue;

        // EZ-Template ez::as::auton_selector.autons_add({ Auton("Name", fn), ... }) or { "Name", fn }
        const ezRegex = /Auton\s*\(\s*"([^"]+)"\s*,\s*([a-zA-Z0-9_]+)/g;
        let ezM;
        while ((ezM = ezRegex.exec(content)) !== null) {
          selectorType = "ez_selector";
          if (!selectorFile) selectorFile = path;
          addRoute(ezM[1].trim(), ezM[2].trim(), routes.length, path);
        }

        const autonsAddRegex = /autons_add\s*\(\s*\{([\s\S]*?)\}\s*\)/g;
        let addM;
        while ((addM = autonsAddRegex.exec(content)) !== null) {
          selectorType = "ez_selector";
          if (!selectorFile) selectorFile = path;
          const pairRegex = /\{\s*"([^"]+)"\s*,\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}/g;
          let pM;
          while ((pM = pairRegex.exec(addM[1])) !== null) {
            addRoute(pM[1].trim(), pM[2].trim(), routes.length, path);
          }
        }

        // RW-Template / VEXcode switch (current_auton_selection) / switch (auton)
        const switchHeadRegex = /switch\s*\(\s*([a-zA-Z0-9_]*auton[a-zA-Z0-9_]*|[a-zA-Z0-9_]*select[a-zA-Z0-9_]*|auton_type)\s*\)\s*\{/gi;
        let swM;
        while ((swM = switchHeadRegex.exec(content)) !== null) {
          if (!selectorType) selectorType = selectorFile ? "rw_selector" : "rw_selector";
          if (!selectorFile) selectorFile = path;
          const swBody = extractBalancedSwitchBody(content, swM.index + swM[0].length - 1);
          const caseRegex = /case\s+([a-zA-Z0-9_:]+)\s*:([\s\S]*?)(?=\bcase\b|\bdefault\b|$)/g;
          let cM;
          while ((cM = caseRegex.exec(swBody)) !== null) {
            const caseVal = cM[1].trim();
            const caseBody = cM[2];
            const callMatch = caseBody.match(/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*\)\s*;/);
            const commentMatch = caseBody.match(/\/\/\s*([^\n]+)/);
            if (callMatch && !["break", "wait", "delay", "stopChassis"].includes(callMatch[1])) {
              addRoute(
                commentMatch ? commentMatch[1].trim() : `${callMatch[1]}`,
                callMatch[1],
                caseVal,
                path
              );
            }
          }
        }

        // RW-Template style selector state indicators without explicit case body matched above
        if (!selectorType && /\b(?:current_auton_selection|auton_selection|displayAutonSelector|drawAutonSelector|runAutonSelector|AutonSelector)\b/.test(content)) {
          selectorType = "rw_selector";
          if (!selectorFile) selectorFile = path;
        }
      }

      const kind = selectorType === "ez_selector" ? "ez_template" : (selectorType ? "rw_template" : null);
      return {
        hasSelector: Boolean(selectorType || routes.length > 0),
        type: selectorType,
        kind,
        selectorFile,
        sourceFile: selectorFile,
        routes
      };
    }

    // Discover subproject folders inside multi-folder GitHub repos / archives / dropped folders
    discoverProjectFolders(rawFilesMap) {
      if (!rawFilesMap || typeof rawFilesMap !== "object") {
        return { baseFiles: {}, wrapperName: "", folders: [], needsSelection: false };
      }

      let baseFiles = {};
      for (const [rawKey, rawVal] of Object.entries(rawFilesMap)) {
        if (!rawKey) continue;
        const cleanKey = rawKey.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").trim();
        if (!cleanKey) continue;
        baseFiles[cleanKey] = typeof rawVal === "string" ? rawVal : String(rawVal || "");
      }

      // Unwrap outer single archive wrapper directory (e.g. Owner-Repo-sha/) ONLY if every file shares it
      // and it is not already a VEX project subdirectory (src/include/firmware)
      let wrapperName = "";
      for (let depth = 0; depth < 3; depth++) {
        const keys = Object.keys(baseFiles);
        if (keys.length <= 1) break;
        const firstSeg = keys[0].split("/")[0];
        const lowerFirst = (firstSeg || "").toLowerCase();
        if (!firstSeg || !keys[0].includes("/") || ["src", "include", "firmware", "autons"].includes(lowerFirst)) break;
        if (!keys.every((k) => k.startsWith(firstSeg + "/"))) break;

        const unwrapped = {};
        const prefixLen = firstSeg.length + 1;
        for (const [k, v] of Object.entries(baseFiles)) {
          unwrapped[k.substring(prefixLen)] = v;
        }
        wrapperName = firstSeg;
        baseFiles = unwrapped;
      }

      const allPaths = Object.keys(baseFiles);
      const candidateDirs = new Set();

      for (const p of allPaths) {
        const lp = p.toLowerCase();
        const parts = p.split("/");

        // Ignore library internal folders from creating spurious project roots
        if (/^(?:.*\/)?(?:firmware|include\/(?:pros|lemlib|okapi|ez-template|jar-template|api)|bin|build|\.git)\//i.test(p)) {
          continue;
        }

        if (parts.length === 1) {
          if (/\.(cpp|c|cc|h|hpp|v5code|v5cpp|vex|pros)$/i.test(lp) || lp === "project.pros" || lp === "makefile") {
            candidateDirs.add("");
          }
          continue;
        }

        // Pattern: <dir>/src/..., <dir>/include/..., <dir>/project.pros, <dir>/Makefile, <dir>/*.v5code
        const srcIdx = parts.findIndex((seg) => seg.toLowerCase() === "src" || seg.toLowerCase() === "include");
        if (srcIdx === 0) {
          candidateDirs.add("");
          continue;
        }
        if (srcIdx > 0) {
          candidateDirs.add(parts.slice(0, srcIdx).join("/"));
          continue;
        }

        const fileNameLower = parts[parts.length - 1].toLowerCase();
        if (fileNameLower === "project.pros" || fileNameLower === "makefile" || /\.(v5code|v5cpp|vex)$/.test(fileNameLower)) {
          candidateDirs.add(parts.slice(0, -1).join("/"));
          continue;
        }

        // Flat code folder without src/: e.g. CompBot/autons.cpp or SkillsBot/main.cpp
        if (/\.(cpp|c|cc)$/.test(fileNameLower)) {
          const parentDir = parts.slice(0, -1).join("/");
          candidateDirs.add(parentDir);
        }
      }

      // Collapse folders that are strictly nested subdirs of an already-discovered project folder
      // (for example, `CompBot/subsystems` when `CompBot` already has `CompBot/src/` or `CompBot/project.pros`)
      const dirList = Array.from(candidateDirs);
      const filteredDirs = dirList.filter((dir) => {
        if (dir === "") return true;
        const segments = dir.split("/");
        for (let i = 1; i < segments.length; i++) {
          const ancestor = segments.slice(0, i).join("/");
          if (candidateDirs.has(ancestor)) {
            const ancestorHasMarker = allPaths.some((p) => {
              const rel = ancestor ? (p.startsWith(ancestor + "/") ? p.substring(ancestor.length + 1) : "") : p;
              return /^(?:src|include)\//i.test(rel) || /^(?:project\.pros|makefile|.*\.(?:v5code|v5cpp|vex))$/i.test(rel);
            });
            if (ancestorHasMarker) return false;
          }
        }
        return true;
      });

      // If "" is only present because of stray root files AND there are real subfolder projects, drop "" unless root itself has main/autons
      const rootHasProjectFiles = allPaths.some((p) => /^(?:src|include)\//i.test(p) || /^(?:main|auton|autons|autonomous|robot-config)\.(?:cpp|c|h|hpp)$/i.test(p) || /^(?:project\.pros|.*\.(?:v5code|v5cpp|vex))$/i.test(p));
      const finalDirs = filteredDirs.filter((d) => d !== "" || rootHasProjectFiles);
      const effectiveDirs = finalDirs.length > 0 ? finalDirs : (filteredDirs.length > 0 ? filteredDirs : [""]);

      const folders = effectiveDirs.map((dir) => {
        const prefix = dir ? dir + "/" : "";
        const scopedFiles = {};
        for (const [k, v] of Object.entries(baseFiles)) {
          if (!dir) {
            // If user picks root alongside subfolder projects, exclude sibling project subdirs
            const belongsToSubdir = effectiveDirs.some((other) => other && other !== "" && k.startsWith(other + "/"));
            if (!belongsToSubdir) scopedFiles[k] = v;
          } else if (k.startsWith(prefix)) {
            scopedFiles[k.substring(prefix.length)] = v;
          }
        }

        const autonCandidates = this.rankAutonCandidates(scopedFiles);
        const primaryAuton = autonCandidates.length > 0 ? autonCandidates[0].path : null;
        const library = this.detectLibraryForFiles(scopedFiles);
        const selectorInfo = this.detectAutonSelectorInfo(scopedFiles);
        const cppCount = Object.keys(scopedFiles).filter((f) => /\.(cpp|c|cc|h|hpp)$/i.test(f)).length;

        return {
          folder: dir,
          displayName: dir || "Root (/)",
          fileCount: Object.keys(scopedFiles).length,
          cppCount,
          library,
          autonCandidates,
          primaryAuton,
          selectorInfo,
          scopedFiles
        };
      }).filter((f) => f.fileCount > 0);

      folders.sort((a, b) => {
        // Put folders that actually contain autonomous code / PROS/VEX projects first
        const aScore = (a.primaryAuton ? 100 : 0) + a.cppCount;
        const bScore = (b.primaryAuton ? 100 : 0) + b.cppCount;
        return bScore - aScore || a.displayName.localeCompare(b.displayName);
      });

      const needsSelection =
        folders.length > 1 ||
        (folders.length === 1 && folders[0].autonCandidates.filter((c) => !c.isSelectorFile && c.score >= 300).length > 1);

      return {
        baseFiles,
        wrapperName,
        folders,
        needsSelection
      };
    }

    // Normalizes file structures from imported folder trees, ZIP archives, GitHub repos, and JSON dumps
    normalizeFiles(filesMap, options = {}) {
      if (!filesMap || typeof filesMap !== "object") return {};
      let workingMap = {};

      // 1. Sanitize keys: backslashes to slashes, strip leading ./ and /, trim
      for (const [rawKey, rawContent] of Object.entries(filesMap)) {
        if (!rawKey) continue;
        const cleanKey = rawKey.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").trim();
        if (!cleanKey) continue;
        workingMap[cleanKey] = typeof rawContent === "string" ? rawContent : String(rawContent || "");
      }

      // 2. Scope strictly to chosen project folder when provided (or auto-discover single subproject folder)
      if (typeof options.selectedFolder === "string" && options.selectedFolder.trim() !== "") {
        const prefix = options.selectedFolder.replace(/\\/g, "/").replace(/^(\.\/|\/)+|\/+$/g, "") + "/";
        const scoped = {};
        for (const [k, v] of Object.entries(workingMap)) {
          if (k.startsWith(prefix)) {
            scoped[k.substring(prefix.length)] = v;
          }
        }
        if (Object.keys(scoped).length > 0) {
          workingMap = scoped;
        }
      } else if (options.autoScope !== false) {
        const discovered = this.discoverProjectFolders(workingMap);
        if (discovered.folders.length === 1 && discovered.folders[0].folder) {
          workingMap = discovered.folders[0].scopedFiles;
        }
      }

      const normalized = { ...workingMap };

      // 3. Canonical autonomous routine discovery (NEVER mistake selector files like auton-selector.cpp for autons.cpp)
      let foundAutonKey = null;
      if (options.selectedAutonFile && normalized[options.selectedAutonFile] && normalized[options.selectedAutonFile].trim().length > 0) {
        foundAutonKey = options.selectedAutonFile;
      } else {
        const ranked = this.rankAutonCandidates(normalized);
        const bestCandidate = ranked.find((c) => !c.isSelectorFile && c.score > 0 && c.path !== "src/main.cpp" && c.path !== "main.cpp");
        if (bestCandidate) {
          foundAutonKey = bestCandidate.path;
        } else {
          const autonCandidates = [
            "src/autons.cpp",
            "autons.cpp",
            "src/autonomous.cpp",
            "autonomous.cpp",
            "src/auton.cpp",
            "auton.cpp"
          ];
          foundAutonKey = autonCandidates.find((k) => normalized[k] && normalized[k].trim().length > 0) || null;
        }
      }

      if (foundAutonKey) {
        const autonCode = normalized[foundAutonKey];
        normalized["src/autons.cpp"] = autonCode;
        // Remove identical root alias duplicate if both src/autons.cpp and autons.cpp would clutter tree/compiler
        if (foundAutonKey === "autons.cpp" && normalized["autons.cpp"] === normalized["src/autons.cpp"]) {
          delete normalized["autons.cpp"];
        }
        console.log(`[ProjectManager] Mapped autonomous code from "${foundAutonKey}" -> "src/autons.cpp" (${autonCode.length} chars)`);
      }

      // 4. Canonical non-duplicating normalization for flat repos (only migrate root file -> canonical path if canonical missing)
      const promoteIfCanonicalMissing = (rootName, canonicalName) => {
        if (!normalized[canonicalName] && normalized[rootName]) {
          normalized[canonicalName] = normalized[rootName];
          delete normalized[rootName];
        }
      };
      promoteIfCanonicalMissing("main.cpp", "src/main.cpp");
      promoteIfCanonicalMissing("main.h", "include/main.h");
      promoteIfCanonicalMissing("vex.h", "include/vex.h");
      promoteIfCanonicalMissing("robot-config.h", "include/robot-config.h");
      promoteIfCanonicalMissing("robot-config.cpp", "src/robot-config.cpp");

      return normalized;
    }

    // Where this project keeps a well-known file, e.g. src/robot-config.cpp -> custom/src/robot-config.cpp
    resolvePath(path) {
      const files = this.project?.files || {};
      return (FILE_ALIASES[path] || []).find((f) => typeof files[f] === "string") || path;
    }

    getFile(filename) {
      if (!this.project || !this.project.files) return "";
      if (!filename || typeof filename !== "string") return "";

      // 1. Direct match
      const direct = this.project.files[filename];
      if (direct !== undefined && typeof direct === "string") {
        return direct;
      }

      // 2. Cleaned match
      const clean = filename.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").trim();
      if (this.project.files[clean] !== undefined && typeof this.project.files[clean] === "string") {
        return this.project.files[clean];
      }

      // 3. Robust alias resolution for autonomous C++ routines
      if (
        clean === "src/autons.cpp" ||
        clean === "autons.cpp" ||
        clean === "src/auton.cpp" ||
        clean === "auton.cpp" ||
        clean === "src/autonomous.cpp" ||
        clean === "autonomous.cpp"
      ) {
        const autonCandidates = [
          "src/autons.cpp",
          "autons.cpp",
          "src/autonomous.cpp",
          "autonomous.cpp",
          "src/auton.cpp",
          "auton.cpp"
        ];
        if (this.project.autonSourceFile && this.project.files[this.project.autonSourceFile]) {
          return this.project.files[this.project.autonSourceFile];
        }
        for (const candidate of autonCandidates) {
          const val = this.project.files[candidate];
          if (val !== undefined && typeof val === "string" && val.length > 0) {
            return val;
          }
        }
      }

      // 4. Robust alias resolution for main.cpp
      if (clean === "src/main.cpp" || clean === "main.cpp") {
        const val = this.project.files[this.resolvePath("src/main.cpp")];
        if (val !== undefined && typeof val === "string") {
          return val;
        }
      }

      // 5. Robust alias resolution for include/main.h & vex.h
      if (clean === "include/main.h" || clean === "main.h") {
        const val = this.project.files["include/main.h"] ?? this.project.files["main.h"];
        if (val !== undefined && typeof val === "string") {
          return val;
        }
      }
      if (clean === "include/vex.h" || clean === "vex.h") {
        const val = this.project.files["include/vex.h"] ?? this.project.files["vex.h"];
        if (val !== undefined && typeof val === "string") {
          return val;
        }
      }

      // 6. Robust alias resolution for robot-config
      if (clean === "include/robot-config.h" || clean === "robot-config.h") {
        const val = this.project.files[this.resolvePath("include/robot-config.h")];
        if (val !== undefined && typeof val === "string") {
          return val;
        }
      }
      if (clean === "src/robot-config.cpp" || clean === "robot-config.cpp") {
        const val = this.project.files[this.resolvePath("src/robot-config.cpp")];
        if (val !== undefined && typeof val === "string") {
          return val;
        }
      }

      // 7. Prefix fallbacks
      if (!clean.startsWith("src/") && this.project.files["src/" + clean] !== undefined) {
        return this.project.files["src/" + clean];
      }
      if (!clean.startsWith("include/") && this.project.files["include/" + clean] !== undefined) {
        return this.project.files["include/" + clean];
      }

      return "";
    }

    setFile(filename, content, immediate = false) {
      if (!this.project) this.initDefaultProject();
      if (!this.project.files) this.project.files = {};
      this.project.isDefault = false;
      this.project.updatedAt = Date.now();

      const clean = filename ? filename.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").trim() : filename;
      const baseline = this.lastSavedFileHashes.get(clean) ?? this.lastSavedFileHashes.get(filename);
      this.project.files[clean] = content;

      // Keep any existing alias & mapped auton source file in sync without spawning duplicates
      if (clean === "src/autons.cpp" || clean === "autons.cpp") {
        this.project.files["src/autons.cpp"] = content;
        if (this.project.files["autons.cpp"] !== undefined) {
          this.project.files["autons.cpp"] = content;
        }
        if (this.project.autonSourceFile && this.project.autonSourceFile !== "src/autons.cpp" && this.project.files[this.project.autonSourceFile] !== undefined) {
          this.project.files[this.project.autonSourceFile] = content;
        }
      } else if (clean === "src/main.cpp" || clean === "main.cpp") {
        this.project.files["src/main.cpp"] = content;
        if (this.project.files["main.cpp"] !== undefined) {
          this.project.files["main.cpp"] = content;
        }
      }

      if (baseline !== undefined && baseline === content) {
        this.changedFiles.delete(clean);
        if (this.changedFiles.size === 0) {
          this.markDirty(false);
        }
      } else {
        this.changedFiles.add(clean);
        this.markDirty(true);
      }

      if (immediate) {
        if (this.debounceSaveTimer) {
          clearTimeout(this.debounceSaveTimer);
          this.debounceSaveTimer = null;
        }
        this.saveChangesOnly();
      } else {
        this.scheduleDebouncedSave();
      }
    }

    scheduleDebouncedSave() {
      if (this.debounceSaveTimer) clearTimeout(this.debounceSaveTimer);
      this.debounceSaveTimer = setTimeout(() => {
        this.debounceSaveTimer = null;
        this.saveChangesOnly();
      }, 800);
    }

    // -------------------------------------------------------------
    // Versioning, Snapshots & Raw C++ Protection Engine
    // -------------------------------------------------------------
    async initVersionHistory() {
      try {
        const stored = await idbGet("file_versions_history");
        if (stored && typeof stored === "object") {
          this.versions = stored;
          // Enforce 50-version limit to prevent massive files in Google Drive
          for (const key in this.versions) {
            if (Array.isArray(this.versions[key])) {
              if (this.versions[key].length > 50) {
                this.versions[key].length = 50;
              }
            }
          }
          await idbPut("file_versions_history", this.versions).catch(() => {});
        } else {
          this.versions = {};
        }
      } catch (e) {
        this.versions = {};
      }

      // If src/autons.cpp exists and has no version snapshot yet, create initial baseline snapshot
      const autonsCode = this.getFile("src/autons.cpp");
      if (autonsCode && (!this.versions["src/autons.cpp"] || this.versions["src/autons.cpp"].length === 0)) {
        this.createVersionSnapshot("src/autons.cpp", "initial", "Initial Baseline C++ Auton", autonsCode);
      }
      this.updateVersionCountBadges();
      this.wireVersionHistoryUI();
    }

    createVersionSnapshot(fileName = "src/autons.cpp", source = "manual", label = "", explicitContent = null, authorInfo = null) {
      if (!fileName) fileName = "src/autons.cpp";
      const content = explicitContent !== null ? explicitContent : this.getFile(fileName);
      if (!content || typeof content !== "string" || content.trim().length === 0) return null;

      if (!this.versions) this.versions = {};
      if (!this.versions[fileName]) this.versions[fileName] = [];

      const list = this.versions[fileName];
      // Avoid duplicate consecutive identical snapshots
      if (list.length > 0 && list[0].content === content && source !== "manual") {
        return list[0];
      }

      const now = Date.now();
      const timeStr = new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const dateStr = new Date(now).toLocaleDateString([], { month: "short", day: "numeric" });

      let defaultLabel = "Version Snapshot";
      if (source === "ide") defaultLabel = "Raw C++ Code Edit in IDE";
      else if (source === "before_blocks_sync") defaultLabel = "Preserved Raw C++ before Blocks Sync";
      else if (source === "blocks_merge") defaultLabel = "Blocks Merge & Overwrite";
      else if (source === "blocks_append") defaultLabel = "Blocks Append Routine";
      else if (source === "restore") defaultLabel = "Backup before Version Restore";
      else if (source === "manual") defaultLabel = "Manual Checkpoint";
      else if (source === "initial") defaultLabel = "Initial Workspace Baseline";

      const isTeam = Boolean(this.isTeam || this.project?.isTeam || (typeof window !== "undefined" && window.location && window.location.pathname.includes("team")));
      const auth = authorInfo || (typeof window !== "undefined" && window.currentUserTeamMember) || null;
      let userEmail = auth?.email || (typeof localStorage !== "undefined" ? localStorage.getItem("lemlib_saved_google_email") : "") || "";
      let userName = auth?.displayName || (userEmail ? userEmail.split("@")[0] : "Programmer");
      let userRole = auth?.role || "Programmer";

      const snapshot = {
        id: "v_" + now + "_" + Math.random().toString(36).substring(2, 7),
        fileName,
        content,
        timestamp: now,
        dateStr: `${dateStr} · ${timeStr}`,
        source,
        label: label || defaultLabel,
        linesCount: content.split("\n").length,
        sizeBytes: typeof Blob !== "undefined" ? new Blob([content]).size : content.length,
        authorEmail: userEmail,
        authorName: userName,
        authorRole: userRole,
        actionSummary: label || defaultLabel
      };

      list.unshift(snapshot);
      const maxLimit = isTeam ? 500 : 50;
      if (list.length > maxLimit) list.length = maxLimit;

      // Persist to IndexedDB asynchronously
      idbPut("file_versions_history", this.versions).catch(() => {});

      if (source === "ide") this.markHandEdited(fileName);

      this.notifyListeners("version_created", snapshot);
      this.updateVersionCountBadges();
      return snapshot;
    }

    getVersionHistory(fileName = "src/autons.cpp") {
      if (!this.versions) this.versions = {};
      return this.versions[fileName] || [];
    }

    restoreVersion(versionId, fileName = "src/autons.cpp") {
      const list = this.getVersionHistory(fileName);
      const target = list.find(v => v.id === versionId);
      if (!target) {
        throw new Error("Version snapshot not found: " + versionId);
      }

      // Auto-backup current state first so no state can ever be lost
      this.createVersionSnapshot(fileName, "restore", `Auto-Backup before Restoring (${target.label})`);

      // Overwrite file with target snapshot content
      this.setFile(fileName, target.content, false);
      this.markHandEdited(fileName);
      this.markDirty(true);
      this.saveLocal().catch(() => {});

      this.notifyListeners("version_restored", target);
      this.updateVersionCountBadges();
      return target;
    }

    deleteVersion(versionId, fileName = "src/autons.cpp") {
      const list = this.getVersionHistory(fileName);
      const idx = list.findIndex(v => v.id === versionId);
      if (idx !== -1) {
        list.splice(idx, 1);
        idbPut("file_versions_history", this.versions).catch(() => {});
        this.notifyListeners("version_deleted", { versionId, fileName });
        this.updateVersionCountBadges();
        return true;
      }
      return false;
    }

    clearVersionHistory(fileName = "src/autons.cpp") {
      if (this.versions && this.versions[fileName]) {
        this.versions[fileName] = [];
        idbPut("file_versions_history", this.versions).catch(() => {});
        this.notifyListeners("version_cleared", { fileName });
        this.updateVersionCountBadges();
      }
    }

    diffLines(currentText, snapshotText) {
      const linesA = (currentText || "").split("\n");
      const linesB = (snapshotText || "").split("\n");
      const diff = [];
      const maxLines = Math.max(linesA.length, linesB.length);
      for (let i = 0; i < maxLines; i++) {
        const a = linesA[i];
        const b = linesB[i];
        if (a === undefined) {
          diff.push({ type: "added_in_snapshot", lineNum: i + 1, text: b });
        } else if (b === undefined) {
          diff.push({ type: "removed_in_snapshot", lineNum: i + 1, text: a });
        } else if (a === b) {
          diff.push({ type: "same", lineNum: i + 1, text: b });
        } else {
          diff.push({ type: "changed_in_snapshot", lineNum: i + 1, text: b, origText: a });
        }
      }
      return diff;
    }

    updateVersionCountBadges() {
      if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
      const list = this.getVersionHistory(this._activeVersionFile || "src/autons.cpp");
      const count = list.length;
      const ideBadge = document.getElementById("ideVersionCount");
      const bannerBadge = document.getElementById("bannerVersionCount");
      if (ideBadge) ideBadge.textContent = String(count);
      if (bannerBadge) bannerBadge.textContent = String(count);
    }

    openVersionHistoryModal(targetFile = "src/autons.cpp", selectVersionId = null) {
      const modal = document.getElementById("versionHistoryModal");
      if (!modal) return;

      const fileSelect = document.getElementById("versionFileSelect");
      if (fileSelect && this.project?.files) {
        fileSelect.innerHTML = "";
        const fileNames = Object.keys(this.project.files).sort();
        const sorted = ["src/autons.cpp", ...fileNames.filter(f => f !== "src/autons.cpp")];
        sorted.forEach(fname => {
          if (this.project.files[fname] !== undefined) {
            const opt = document.createElement("option");
            opt.value = fname;
            opt.textContent = fname + (fname === "src/autons.cpp" ? " (Autonomous Routines)" : "");
            if (fname === targetFile) opt.selected = true;
            fileSelect.appendChild(opt);
          }
        });
      }

      this._activeVersionFile = targetFile;
      this._selectedVersionId = selectVersionId;
      this._versionDiffActive = false;

      this.renderVersionHistoryList(targetFile);
      modal.hidden = false;
      modal.classList.add("open");
    }

    closeVersionHistoryModal() {
      const modal = document.getElementById("versionHistoryModal");
      if (modal) {
        modal.hidden = true;
        modal.classList.remove("open");
      }
    }

    renderVersionHistoryList(targetFile) {
      const list = this.getVersionHistory(targetFile);
      const container = document.getElementById("versionListContainer");
      const countBadge = document.getElementById("versionListCountBadge");
      const statsPill = document.getElementById("versionStatsPill");
      const currentCode = this.getFile(targetFile) || "";

      if (countBadge) countBadge.textContent = String(list.length);
      if (statsPill) statsPill.textContent = `${list.length} snapshot${list.length === 1 ? '' : 's'} for ${targetFile}`;

      if (!container) return;
      container.innerHTML = "";

      if (list.length === 0) {
        container.innerHTML = `
          <div style="padding:28px 16px;text-align:center;color:var(--muted);font-size:0.85rem;">
            No versions saved for this file yet.<br/>
            Click <strong>+ Save Version</strong> to create your first checkpoint.
          </div>
        `;
        this.renderVersionPreview(null, currentCode);
        return;
      }

      if (!this._selectedVersionId || !list.some(v => v.id === this._selectedVersionId)) {
        this._selectedVersionId = list[0].id;
      }

      list.forEach((v) => {
        const isSelected = v.id === this._selectedVersionId;
        const isCurrent = v.content === currentCode;

        let sourceClass = "source-ide";
        let sourceName = "IDE C++";

        if (v.source === "before_blocks_sync") {
          sourceClass = "source-sync";
          sourceName = "Pre-Sync Backup";
        } else if (v.source === "blocks_merge") {
          sourceClass = "source-merge";
          sourceName = "Blocks Overwrite";
        } else if (v.source === "blocks_append") {
          sourceClass = "source-merge";
          sourceName = "Blocks Append";
        } else if (v.source === "restore") {
          sourceClass = "source-restore";
          sourceName = "Restored Backup";
        } else if (v.source === "manual") {
          sourceClass = "source-manual";
          sourceName = "Checkpoint";
        } else if (v.source === "initial") {
          sourceClass = "source-initial";
          sourceName = "Baseline";
        }

        const authorLine = (v.authorName || v.authorEmail)
          ? `<div style="font-size:0.75rem;color:var(--accent-text);margin:3px 0;display:flex;align-items:center;gap:4px;">
               <span style="font-weight:600;">${String(v.authorName || v.authorEmail).replace(/</g, '&lt;')}</span>
               <span style="background:var(--accent-soft);color:var(--accent-text);padding:1px 5px;border-radius:var(--radius);font-size:0.75rem;font-weight:700;">${String(v.authorRole || 'Member').replace(/</g, '&lt;')}</span>
             </div>`
          : '';

        const card = document.createElement("div");
        card.className = `version-item-card ${isSelected ? 'selected' : ''} ${isCurrent ? 'current-active' : ''}`;
        card.innerHTML = `
          <div class="version-item-top">
            <span class="version-source-pill ${sourceClass}">${sourceName}</span>
            <span class="version-date">${String(v.dateStr || "").replace(/</g, "&lt;")}</span>
          </div>
          <div class="version-item-label">${String(v.label || 'Saved Version').replace(/</g, '&lt;')}</div>
          ${authorLine}
          <div class="version-item-footer">
            <span>${v.linesCount} lines · ${(v.sizeBytes / 1024).toFixed(1)} KB</span>
            ${isCurrent ? '<span class="version-active-tag">CURRENT ACTIVE</span>' : ''}
          </div>
        `;

        card.onclick = () => {
          this._selectedVersionId = v.id;
          this.renderVersionHistoryList(targetFile);
        };

        container.appendChild(card);
      });

      const selected = list.find(v => v.id === this._selectedVersionId) || list[0];
      this.renderVersionPreview(selected, currentCode);
    }

    renderVersionPreview(version, currentCode) {
      const titleEl = document.getElementById("versionPreviewTitle");
      const metaEl = document.getElementById("versionPreviewMeta");
      const codeView = document.getElementById("versionCodeView");
      const btnDiff = document.getElementById("btnToggleDiffView");
      const btnRestore = document.getElementById("btnRestoreVersionCode");
      const btnCopy = document.getElementById("btnCopyVersionCode");
      const btnDownload = document.getElementById("btnDownloadVersionCode");
      const btnDelete = document.getElementById("btnDeleteVersionSnapshot");

      if (!version) {
        if (titleEl) titleEl.textContent = "No Version Selected";
        if (metaEl) metaEl.textContent = "--";
        if (codeView) codeView.textContent = "// No version selected";
        if (btnRestore) btnRestore.disabled = true;
        if (btnCopy) btnCopy.disabled = true;
        if (btnDownload) btnDownload.disabled = true;
        if (btnDelete) btnDelete.disabled = true;
        return;
      }

      if (btnRestore) btnRestore.disabled = false;
      if (btnCopy) btnCopy.disabled = false;
      if (btnDownload) btnDownload.disabled = false;
      if (btnDelete) btnDelete.disabled = false;

      if (titleEl) titleEl.textContent = version.label || "Version Snapshot";
      if (metaEl) {
        const isCurrent = version.content === currentCode;
        metaEl.textContent = `${version.linesCount} lines · ${(version.sizeBytes / 1024).toFixed(1)} KB · ${version.dateStr}${isCurrent ? ' (Matching Active)' : ''}`;
      }

      if (btnDiff) {
        btnDiff.textContent = this._versionDiffActive ? "Show Raw Code" : "Compare Diff";
      }

      if (!codeView) return;

      if (this._versionDiffActive) {
        const diff = this.diffLines(currentCode, version.content);
        let html = "";
        diff.forEach(item => {
          const esc = (item.text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          if (item.type === "added_in_snapshot") {
            html += `<div class="diff-line diff-added" style="background:var(--green-soft);color:var(--green-text);"><span class="diff-prefix">+</span> ${esc}</div>`;
          } else if (item.type === "removed_in_snapshot") {
            html += `<div class="diff-line diff-removed" style="background:var(--red-soft);color:var(--red-text);"><span class="diff-prefix">-</span> ${esc}</div>`;
          } else if (item.type === "changed_in_snapshot") {
            const origEsc = (item.origText || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            html += `<div class="diff-line diff-removed" style="background:var(--red-soft);color:var(--red-text);"><span class="diff-prefix">-</span> ${origEsc}</div>`;
            html += `<div class="diff-line diff-added" style="background:var(--green-soft);color:var(--green-text);"><span class="diff-prefix">+</span> ${esc}</div>`;
          } else {
            html += `<div class="diff-line" style="color:var(--muted);"><span class="diff-prefix" style="color:var(--muted);"> </span> ${esc}</div>`;
          }
        });
        codeView.innerHTML = html || `<div style="color:var(--muted);">No code differences.</div>`;
      } else {
        codeView.textContent = version.content;
      }
    }

    wireVersionHistoryUI() {
      if (this._uiWired) return;
      this._uiWired = true;

      const modal = document.getElementById("versionHistoryModal");
      if (!modal) return;

      const btnClose = document.getElementById("btnVersionModalClose");
      const btnDone = document.getElementById("btnVersionModalDone");
      const fileSelect = document.getElementById("versionFileSelect");
      const btnCreate = document.getElementById("btnCreateCheckpoint");
      const inputLabel = document.getElementById("inputNewCheckpointLabel");
      const btnDiff = document.getElementById("btnToggleDiffView");
      const btnRestore = document.getElementById("btnRestoreVersionCode");
      const btnCopy = document.getElementById("btnCopyVersionCode");
      const btnDownload = document.getElementById("btnDownloadVersionCode");
      const btnDelete = document.getElementById("btnDeleteVersionSnapshot");

      const closeHandler = () => this.closeVersionHistoryModal();
      if (btnClose) btnClose.onclick = closeHandler;
      if (btnDone) btnDone.onclick = closeHandler;

      if (fileSelect) {
        fileSelect.onchange = () => {
          this._activeVersionFile = fileSelect.value;
          this._selectedVersionId = null;
          this.renderVersionHistoryList(this._activeVersionFile);
        };
      }

      if (btnCreate) {
        btnCreate.onclick = () => {
          const lbl = inputLabel ? inputLabel.value.trim() : "";
          const target = this._activeVersionFile || "src/autons.cpp";
          const snap = this.createVersionSnapshot(target, "manual", lbl || "Manual Checkpoint");
          if (inputLabel) inputLabel.value = "";
          if (snap) {
            this._selectedVersionId = snap.id;
            this.renderVersionHistoryList(target);
            if (typeof showToast === "function") {
              showToast(`Created version checkpoint: "${snap.label}"`);
            }
          }
        };
      }

      if (btnDiff) {
        btnDiff.onclick = () => {
          this._versionDiffActive = !this._versionDiffActive;
          const currentCode = this.getFile(this._activeVersionFile || "src/autons.cpp") || "";
          const list = this.getVersionHistory(this._activeVersionFile || "src/autons.cpp");
          const selected = list.find(v => v.id === this._selectedVersionId);
          this.renderVersionPreview(selected, currentCode);
        };
      }

      if (btnCopy) {
        btnCopy.onclick = () => {
          const list = this.getVersionHistory(this._activeVersionFile || "src/autons.cpp");
          const selected = list.find(v => v.id === this._selectedVersionId);
          if (selected && selected.content) {
            navigator.clipboard.writeText(selected.content).then(() => {
              if (typeof showToast === "function") showToast("Code copied to clipboard!");
            });
          }
        };
      }

      if (btnDownload) {
        btnDownload.onclick = () => {
          const list = this.getVersionHistory(this._activeVersionFile || "src/autons.cpp");
          const selected = list.find(v => v.id === this._selectedVersionId);
          if (selected && selected.content) {
            const fname = (this._activeVersionFile || "autons.cpp").split("/").pop();
            const blob = new Blob([selected.content], { type: "text/plain" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `version_${selected.id}_${fname}`;
            a.click();
            URL.revokeObjectURL(url);
          }
        };
      }

      if (btnDelete) {
        btnDelete.onclick = () => {
          if (!this._selectedVersionId) return;
          if (confirm("Are you sure you want to delete this version snapshot?")) {
            this.deleteVersion(this._selectedVersionId, this._activeVersionFile || "src/autons.cpp");
            this._selectedVersionId = null;
            this.renderVersionHistoryList(this._activeVersionFile || "src/autons.cpp");
          }
        };
      }

      if (btnRestore) {
        btnRestore.onclick = () => {
          if (!this._selectedVersionId) return;
          const list = this.getVersionHistory(this._activeVersionFile || "src/autons.cpp");
          const selected = list.find(v => v.id === this._selectedVersionId);
          if (!selected) return;

          if (confirm(`Restore version "${selected.label}" (${selected.dateStr})?\n\nYour current code will be automatically backed up first.`)) {
            const restored = this.restoreVersion(selected.id, this._activeVersionFile || "src/autons.cpp");

            // If IDE editor active, update its textarea/editor
            if (typeof window.refreshIdeEditorIfActive === "function") {
              window.refreshIdeEditorIfActive(this._activeVersionFile || "src/autons.cpp");
            }

            // If in planner, update banner & reload paths safely
            if (typeof updateProjectBanner === "function") {
              updateProjectBanner();
            }
            if (typeof loadProjectAutonsIntoPlanner === "function") {
              loadProjectAutonsIntoPlanner(false, true);
            }

            this.closeVersionHistoryModal();
            if (typeof showToast === "function") {
              showToast(`Restored version: "${restored.label}" (Previous code backed up)`);
            }
          }
        };
      }
    }


    deleteFile(filename) {
      if (this.project?.files?.[filename]) {
        delete this.project.files[filename];
        if (this.versions && this.versions[filename]) {
          delete this.versions[filename];
          try { idbPut("file_versions_history", this.versions); } catch (_) {}
        }
        this.indexVariables();
        this.markDirty(true);
        this.saveLocal();
        this.notifyListeners("file_deleted");
      }
    }

    renameFile(oldName, newName) {
      if (this.project?.files?.[oldName]) {
        const content = this.project.files[oldName];
        delete this.project.files[oldName];
        this.project.files[newName] = content;
        this.markDirty(true);
        this.saveLocal();
      }
    }

    // -------------------------------------------------------------
    // Variable & Device Indexer (Scans all project headers/scripts)
    // -------------------------------------------------------------
    indexVariables() {
      if (!this.project || !this.project.files) {
        this.symbols = { motors: [], pistons: [], sensors: [], chassis: [], functions: [], constants: [] };
        return this.symbols;
      }

      const isIgnoredSymbol = (name) => {
        if (!name || typeof name !== "string") return true;
        const l = name.toLowerCase();
        return l.startsWith("lv_") || l.startsWith("_lv_") || l.startsWith("lvgl");
      };

      const symbols = {
        motors: [],
        pistons: [],
        sensors: [],
        chassis: [],
        functions: [],
        constants: [],
      };

      const allFiles = Object.entries(this.project.files);

      allFiles.forEach(([fileName, content]) => {
        if (!content || typeof content !== "string") return;
        const lines = content.split("\n");

        lines.forEach((line, lineIdx) => {
          const trimmed = line.trim();
          if (trimmed.startsWith("//") || trimmed.startsWith("/*")) return;

          // 1. Motors & MotorGroups (PROS + VEXcode including '=' syntax)
          const motorMatch = trimmed.match(/(?:extern\s+)?(?:pros::(?:v5::)?Motor|vex::motor|motor)\s+([a-zA-Z0-9_]+)\s*(?:=\s*(?:vex::)?motor\s*)?(?:\(([^)]*)\)|;)/);
          if (motorMatch && motorMatch[1] && !motorMatch[1].includes("Group") && !motorMatch[1].includes("group") && !["left_front", "right_front", "Left1", "Right1"].includes(motorMatch[1])) {
            const name = motorMatch[1];
            const args = motorMatch[2] || "";
            const isVex = trimmed.includes("vex::") || /\bPORT\d+/i.test(args) || /\bratio\d+/i.test(args) || /\bmotor\b/.test(trimmed);
            if (!isIgnoredSymbol(name) && !symbols.motors.some(m => m.name === name)) {
              symbols.motors.push({
                name,
                type: isVex ? "vex::motor" : "pros::Motor",
                args,
                file: fileName,
                line: lineIdx + 1,
                snippet: isVex ? `${name}.spin(fwd, 12, volt);` : `${name}.move(127);`,
                stopSnippet: isVex ? `${name}.stop();` : `${name}.move(0);`,
              });
            }
          }

          // MotorGroups (PROS + VEXcode including '=' syntax)
          const groupMatch = trimmed.match(/(?:extern\s+)?(?:pros::(?:v5::)?MotorGroup|pros::v5::MotorGroup|vex::motor_group|motor_group)\s+([a-zA-Z0-9_]+)/);
          if (groupMatch && groupMatch[1]) {
            const name = groupMatch[1];
            const isVex = trimmed.includes("vex::") || trimmed.includes("motor_group");
            if (!isIgnoredSymbol(name) && !symbols.motors.some(m => m.name === name)) {
              symbols.motors.push({
                name,
                type: isVex ? "vex::motor_group" : "pros::MotorGroup",
                file: fileName,
                line: lineIdx + 1,
                snippet: isVex ? `${name}.spin(fwd, 12, volt);` : `${name}.move(127);`,
                stopSnippet: isVex ? `${name}.stop();` : `${name}.move(0);`,
              });
            }
          }

          // 2. Pneumatics / ADI DigitalOut (PROS + VEXcode including '=' syntax)
          const pistonMatch = trimmed.match(/(?:extern\s+)?(?:(?:pros::)?(?:adi::)?(?:DigitalOut|ADIDigitalOut)|(?:vex::)?(?:digital_out|pneumatics))\s+([a-zA-Z0-9_]+)\s*(?:=\s*(?:vex::)?(?:digital_out|pneumatics)\s*)?(?:\(([^)]*)\)|;)/);
          if (pistonMatch && pistonMatch[1]) {
            const name = pistonMatch[1];
            const port = pistonMatch[2] || "Port";
            const isVex = trimmed.includes("vex::") || trimmed.includes("digital_out") || trimmed.includes("pneumatics");
            if (!isIgnoredSymbol(name) && !symbols.pistons.some(p => p.name === name)) {
              symbols.pistons.push({
                name,
                type: isVex ? "vex::digital_out" : "pros::adi::DigitalOut",
                port,
                file: fileName,
                line: lineIdx + 1,
                snippet: isVex ? `${name}.set(true);` : `${name}.set_value(true);`,
                releaseSnippet: isVex ? `${name}.set(false);` : `${name}.set_value(false);`,
              });
            }
          }

          // 3. Sensors (PROS + VEXcode IMU, Rotation, Distance, GPS, Optical, Brain/Controller)
          const sensorMatch = trimmed.match(/(?:extern\s+)?(?:(?:pros::)?(Imu|Rotation|Distance|GPS|Optical|Controller)|(?:vex::)?(inertial|rotation|distance|gps|optical|brain|controller|bumper|limit))\s+([a-zA-Z0-9_]+)\s*(?:=\s*(?:vex::)?[a-zA-Z0-9_]+\s*)?(?:\(([^)]*)\)|;)/);
          if (sensorMatch && sensorMatch[3]) {
            const rawType = sensorMatch[1] || sensorMatch[2];
            const isVex = Boolean(sensorMatch[2]);
            const name = sensorMatch[3];
            const args = sensorMatch[4] || "";
            if (!isIgnoredSymbol(name) && !symbols.sensors.some(s => s.name === name)) {
              symbols.sensors.push({
                name,
                type: isVex ? `vex::${rawType}` : `pros::${rawType}`,
                args,
                file: fileName,
                line: lineIdx + 1,
                snippet: isVex ? `${name}.rotation(degrees);` : `${name}.get_value();`,
              });
            }
          }

          // 4. Chassis (LemLib, EZ-Template, JAR-Template)
          const chassisMatch = trimmed.match(/(?:extern\s+)?(?:(lemlib::Chassis|ez::Drive|Chassis|Drive))\s+([a-zA-Z0-9_]+)/);
          if (chassisMatch && chassisMatch[2]) {
            const cType = chassisMatch[1];
            const name = chassisMatch[2];
            if (!isIgnoredSymbol(name) && !symbols.chassis.some(c => c.name === name)) {
              symbols.chassis.push({
                name,
                type: cType.includes("::") ? cType : (cType === "Drive" ? "Drive" : cType),
                file: fileName,
                line: lineIdx + 1,
              });
            }
          }

          // 5. Functions & Subsystem Helpers
          // e.g. void setIntake(int speed); or void driveTo(double x, double y, double theta)
          const fnMatch = trimmed.match(/(?:void|int|bool|double|float)\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)\s*(?:\{|;)/);
          if (fnMatch && fnMatch[1]) {
            const fnName = fnMatch[1];
            const params = fnMatch[2];
            if (!isIgnoredSymbol(fnName) && !["initialize", "disabled", "competition_initialize", "autonomous", "opcontrol", "usercontrol", "pre_auton", "main"].includes(fnName)) {
              if (!symbols.functions.some(f => f.name === fnName)) {
                const paramParts = params.trim() && params.trim() !== "void" ? params.split(",").map(p => p.trim()).filter(Boolean) : [];
                let defaultSnippet = `${fnName}();`;
                if (paramParts.length === 1) defaultSnippet = `${fnName}(127);`;
                else if (paramParts.length === 2) defaultSnippet = `${fnName}(24, 24);`;
                else if (paramParts.length >= 3) defaultSnippet = `${fnName}(24, 36, 90);`;
                symbols.functions.push({
                  name: fnName,
                  signature: `${fnName}(${params})`,
                  file: fileName,
                  line: lineIdx + 1,
                  paramCount: paramParts.length,
                  snippet: defaultSnippet,
                });
              }
            }
          }
        });
      });

      if (typeof window !== "undefined" && window.CppTranslator && typeof window.CppTranslator.extractCustomFunctions === "function") {
        try {
          window.CppTranslator.extractCustomFunctions("", this.project.files);
        } catch (_) {}
      }

      this.symbols = symbols;
      this.extractLemLibConfig();
      return symbols;
    }

    // -------------------------------------------------------------
    // LemLib Omniwheel & Dimension Helper
    // -------------------------------------------------------------
    resolveWheelDiameter(raw) {
      if (!raw) return 3.25;
      const str = String(raw).trim();
      if (str.includes("NEW_2") && !str.includes("NEW_275")) return 2.0;
      if (str.includes("OLD_275") || str.includes("NEW_275")) return 2.75;
      if (str.includes("OLD_325") || str.includes("NEW_325")) return 3.25;
      if (str.includes("OLD_4") || str.includes("NEW_4")) return 4.0;
      const num = parseFloat(str.replace(/[^0-9.]/g, ""));
      return isNaN(num) || num <= 0 ? 3.25 : num;
    }

    // -------------------------------------------------------------
    // Extract LemLib Drivetrain, PID Controllers & Sensors from C++
    // -------------------------------------------------------------
    extractLemLibConfig() {
      if (!this.project || !this.project.files) return null;
      const config = {
        drivetrain: {
          trackWidth: 12.0,
          wheelDiam: 3.25,
          driveRpm: 600,
          horizontalDrift: 2.0,
        },
        lateralController: {
          kp: 8.0,
          ki: 0.0,
          kd: 30.0,
          windup: 3.0,
          smallErr: 1.0,
          smallTime: 100,
          largeErr: 3.0,
          largeTime: 500,
          slew: 0,
        },
        angularController: {
          kp: 2.0,
          ki: 0.0,
          kd: 10.0,
          windup: 3.0,
          smallErr: 1.0,
          smallTime: 100,
          largeErr: 3.0,
          largeTime: 500,
          slew: 0,
        },
        trackingWheels: {
          horiz: { name: "horiz_wheel", offset: -2.5, wheelDiam: 2.0, port: 9 },
          vert: { name: "vert_wheel", offset: 0, wheelDiam: 2.75, port: null },
        },
        sensors: {
          imuPort: 10,
          distPort: 15,
        },
        motors: {
          leftPorts: [1, 2, 3],
          rightPorts: [-11, -12, -13],
          gearset: "blue",
        },
        sourceFile: "src/robot-config.cpp",
      };

      const files = this.project.files;
      const allText = Object.entries(files).map(([k, v]) => `// File: ${k}\n${v}`).join("\n\n");

      // 1. Drivetrain
      const dtMatch = allText.match(/(?:extern\s+)?(?:lemlib::)?Drivetrain\s+([a-zA-Z0-9_]+)\s*\(([^;]+)\);/);
      if (dtMatch && dtMatch[2]) {
        const args = dtMatch[2].split(",").map(a => a.trim().replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$/gm, "").trim());
        if (args.length >= 3) {
          const tw = parseFloat(args[2]);
          if (!isNaN(tw) && tw > 0) config.drivetrain.trackWidth = tw;
        }
        if (args.length >= 4) {
          config.drivetrain.wheelDiam = this.resolveWheelDiameter(args[3]);
        }
        if (args.length >= 5) {
          const rpm = parseFloat(args[4]);
          if (!isNaN(rpm) && rpm > 0) config.drivetrain.driveRpm = rpm;
        }
        if (args.length >= 6) {
          const drift = parseFloat(args[5]);
          if (!isNaN(drift) && drift > 0) config.drivetrain.horizontalDrift = drift;
        }
      }

      // 2. Lateral Controller
      const latMatch = allText.match(/(?:extern\s+)?(?:lemlib::)?ControllerSettings\s+(?:lateral_controller|lateralController|lateral_pid|[a-zA-Z0-9_]*lat[a-zA-Z0-9_]*)\s*\(([^;]+)\);/i);
      if (latMatch && latMatch[1]) {
        const args = latMatch[1].split(",").map(a => parseFloat(a.replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$/gm, "").trim()));
        if (!isNaN(args[0])) config.lateralController.kp = args[0];
        if (!isNaN(args[1])) config.lateralController.ki = args[1];
        if (!isNaN(args[2])) config.lateralController.kd = args[2];
        if (!isNaN(args[3])) config.lateralController.windup = args[3];
        if (!isNaN(args[4])) config.lateralController.smallErr = args[4];
        if (!isNaN(args[5])) config.lateralController.smallTime = args[5];
        if (!isNaN(args[6])) config.lateralController.largeErr = args[6];
        if (!isNaN(args[7])) config.lateralController.largeTime = args[7];
        if (!isNaN(args[8])) config.lateralController.slew = args[8];
      }

      // 3. Angular Controller
      const angMatch = allText.match(/(?:extern\s+)?(?:lemlib::)?ControllerSettings\s+(?:angular_controller|angularController|angular_pid|[a-zA-Z0-9_]*ang[a-zA-Z0-9_]*)\s*\(([^;]+)\);/i);
      if (angMatch && angMatch[1]) {
        const args = angMatch[1].split(",").map(a => parseFloat(a.replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$/gm, "").trim()));
        if (!isNaN(args[0])) config.angularController.kp = args[0];
        if (!isNaN(args[1])) config.angularController.ki = args[1];
        if (!isNaN(args[2])) config.angularController.kd = args[2];
        if (!isNaN(args[3])) config.angularController.windup = args[3];
        if (!isNaN(args[4])) config.angularController.smallErr = args[4];
        if (!isNaN(args[5])) config.angularController.smallTime = args[5];
        if (!isNaN(args[6])) config.angularController.largeErr = args[6];
        if (!isNaN(args[7])) config.angularController.largeTime = args[7];
        if (!isNaN(args[8])) config.angularController.slew = args[8];
      }

      // 4. Tracking Wheels
      const twRegex = /(?:extern\s+)?(?:lemlib::)?TrackingWheel\s+([a-zA-Z0-9_]+)\s*\(([^;]+)\);/g;
      let twMatch;
      while ((twMatch = twRegex.exec(allText)) !== null) {
        const name = twMatch[1];
        const args = twMatch[2].split(",").map(a => a.trim());
        const diam = args[1] ? this.resolveWheelDiameter(args[1]) : 2.0;
        const offset = args[2] ? parseFloat(args[2]) : 0;
        if (name.toLowerCase().includes("horiz") || name.toLowerCase().includes("drift")) {
          config.trackingWheels.horiz = { name, offset: isNaN(offset) ? -2.5 : offset, wheelDiam: diam };
        } else if (name.toLowerCase().includes("vert") || name.toLowerCase().includes("fwd")) {
          config.trackingWheels.vert = { name, offset: isNaN(offset) ? 0 : offset, wheelDiam: diam };
        }
      }

      // 5. Sensors (IMU)
      const imuMatch = allText.match(/(?:pros::)?Imu\s+([a-zA-Z0-9_]+)\s*\(\s*([0-9]+)\s*\)/);
      if (imuMatch && imuMatch[2]) {
        config.sensors.imuPort = parseInt(imuMatch[2], 10);
      }

      this.lemlibConfig = config;
      return config;
    }

    // -------------------------------------------------------------
    // Robot settings <-> robot-config.cpp
    // -------------------------------------------------------------

    // Splits a call's arguments, keeping each one's exact position so values can be replaced in place
    _findCallArgs(code, headRegex) {
      const m = headRegex.exec(code);
      if (!m) return null;
      const start = m.index + m[0].length;
      const args = [];
      let depth = 0, from = start;
      const push = (end) => {
        // Trim whitespace and comments from both ends
        let s = from, e = end;
        for (;;) {
          const lead = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(code.slice(s, e));
          if (!lead) break;
          s += lead[0].length;
        }
        const text = code.slice(s, e).replace(/\/\/[^\n]*/g, (c) => " ".repeat(c.length)).replace(/\/\*[\s\S]*?\*\//g, (c) => " ".repeat(c.length)).replace(/\s+$/, "");
        args.push({ start: s, end: s + text.length, text });
      };
      for (let i = start; i < code.length; i++) {
        const c = code[i];
        if (c === "/" && code[i + 1] === "/") { const nl = code.indexOf("\n", i); i = nl < 0 ? code.length : nl; continue; }
        if (c === "/" && code[i + 1] === "*") { const close = code.indexOf("*/", i + 2); i = close < 0 ? code.length : close + 1; continue; }
        if (c === "(" || c === "{" || c === "[") depth++;
        else if (c === ")" && depth === 0) { push(i); return args; }
        else if (c === ")" || c === "}" || c === "]") depth--;
        else if (c === "," && depth === 0) { push(i); from = i + 1; }
      }
      return null;
    }

    // Where each library keeps the settings the planner knows about: call -> { argument index: setting }.
    // RW-Template and JAR-Template gains are in volts; the planner uses LemLib's -127 to 127 scale.
    _robotConfigMap(lib) {
      const V = 12 / 127;
      const gain = (key) => ({ key, scale: V });
      if (lib === "ez_template") {
        return { calls: [
          [/\bez::Drive\s+\w+\s*\(/, { 2: "imuPort", 3: "wheelDiam", 4: "driveRpm" }],
          [/\.\s*pid_drive_constants_set\s*\(/, { 0: "lateralKp", 1: "lateralKi", 2: "lateralKd" }],
          [/\.\s*pid_turn_constants_set\s*\(/, { 0: "angularKp", 1: "angularKi", 2: "angularKd" }],
        ], vars: {} };
      }
      if (lib === "jar_template") {
        return { calls: [
          [/^\s*Drive\s+chassis\s*\(/m, { 3: { key: "imuPort", port: true }, 4: "wheelDiam", 13: { key: "trackWidth", scale: 0.5 } }],
          [/\.\s*set_drive_constants\s*\(/, { 1: gain("lateralKp"), 2: gain("lateralKi"), 3: gain("lateralKd") }],
          [/\.\s*set_turn_constants\s*\(/, { 1: gain("angularKp"), 2: gain("angularKi"), 3: gain("angularKd") }],
        ], vars: {} };
      }
      if (lib === "rw_template") {
        return { calls: [[/\binertial\s+inertial_sensor\s*=\s*inertial\s*\(/, { 0: { key: "imuPort", port: true } }]], vars: {
          distance_between_wheels: "trackWidth",
          distance_kp: gain("lateralKp"), distance_ki: gain("lateralKi"), distance_kd: gain("lateralKd"),
          turn_kp: gain("angularKp"), turn_ki: gain("angularKi"), turn_kd: gain("angularKd"),
        } };
      }
      const controller = (p) => ({ 0: `${p}Kp`, 1: `${p}Ki`, 2: `${p}Kd`, 3: `${p}Windup`, 4: `${p}SmallErr`, 5: `${p}SmallTime`, 6: `${p}LargeErr`, 7: `${p}LargeTime`, 8: `${p}Slew` });
      return { calls: [
        [/\bDrivetrain\s+\w+\s*\(/, { 2: "trackWidth", 3: { key: "wheelDiam", omni: true }, 4: "driveRpm", 5: { key: "lateralDrift", scale: 2 } }],
        [/\bControllerSettings\s+\w*lat\w*\s*\(/i, controller("lateral")],
        [/\bControllerSettings\s+\w*ang\w*\s*\(/i, controller("angular")],
        [/\bImu\s+\w+\s*\(/, { 0: "imuPort" }],
        [/\bRotation\s+\w*(?:horiz|drift)\w*\s*\(/i, { 0: "horizTrackerPort" }],
        [/\bTrackingWheel\s+\w*(?:horiz|drift)\w*\s*\(/i, { 1: { key: "horizTrackerWheelDiam", omni: true }, 2: "horizTrackerOffset" }],
      ], vars: {} };
    }

    _varRegex(name) {
      return new RegExp(`(\\b${name}\\s*=\\s*)(-?[\\d.]+)(?=\\s*[,;])`);
    }

    // Writes the planner's robot settings into the project's own config file. Only the values the
    // planner knows change; motors, ports, comments and everything else stay as they are.
    // Returns the names of the settings it wrote.
    updateRobotConfigCpp(bot) {
      if (!this.project) this.initDefaultProject();
      const lib = this.getProjectLibrary();
      const map = this._robotConfigMap(lib);
      const OMNI = { 2: "lemlib::Omniwheel::NEW_2", 2.75: "lemlib::Omniwheel::NEW_275", 3.25: "lemlib::Omniwheel::NEW_325", 4: "lemlib::Omniwheel::NEW_4" };
      const spec = (s) => (typeof s === "string" ? { key: s } : s);
      const format = (sp, old) => {
        const v = Number(bot[sp.key]);
        if (bot[sp.key] == null || bot[sp.key] === "" || !isFinite(v)) return null;
        if (sp.port) return `${/^vex::/.test(old) ? "vex::" : ""}PORT${Math.round(v)}`;
        if (sp.omni) return OMNI[v] || String(v);
        // Leave the text alone when it already means the same number
        const out = Number((v * (sp.scale || 1)).toFixed(4));
        if (/^-?[\d.]+f?$/.test(old) && Math.abs(parseFloat(old) - out) < 1e-4) return null;
        return String(out);
      };

      const written = new Set();
      const first = this.resolvePath("src/robot-config.cpp");
      const files = this.project.files;
      const candidates = [first, ...Object.keys(files).filter((f) => f !== first && /\.(?:cpp|c|cc)$/i.test(f) && !/(?:^|\/)(?:lemlib|ez-template|jar-template|rw|pros|okapi)\//i.test(f))];
      const done = new Set();
      for (const file of candidates) {
        let code = files[file];
        if (typeof code !== "string") continue;
        const before = code;
        map.calls.forEach(([regex, fields], id) => {
          if (done.has(id)) return;
          const args = this._findCallArgs(code, new RegExp(regex.source, regex.flags));
          if (!args) return;
          done.add(id);
          Object.keys(fields).map(Number).sort((x, y) => y - x).forEach((i) => {
            const arg = args[i];
            if (!arg || !arg.text) return;
            const sp = spec(fields[i]);
            written.add(sp.key);
            const text = format(sp, arg.text);
            if (text != null && text !== arg.text) code = code.slice(0, arg.start) + text + code.slice(arg.end);
          });
        });
        Object.entries(map.vars).forEach(([name, s]) => {
          if (done.has(name) || !this._varRegex(name).test(code)) return;
          done.add(name);
          const sp = spec(s);
          written.add(sp.key);
          code = code.replace(this._varRegex(name), (all, head, old) => { const text = format(sp, old); return text == null ? all : head + text; });
        });
        if (code !== before) {
          this.createVersionSnapshot(file, "manual", "Before writing robot settings", before);
          this._setGeneratedFile(file, code);
        }
      }
      return [...written];
    }

    // Reads the same settings back. Returns only the ones found in the project.
    readRobotConfigCpp() {
      const found = {};
      const files = this.project?.files || {};
      const map = this._robotConfigMap(this.getProjectLibrary());
      const first = this.resolvePath("src/robot-config.cpp");
      const candidates = [first, ...Object.keys(files).filter((f) => f !== first && /\.(?:cpp|c|cc)$/i.test(f) && !/(?:^|\/)(?:lemlib|ez-template|jar-template|rw|pros|okapi)\//i.test(f))];
      const read = (s, text) => {
        const sp = typeof s === "string" ? { key: s } : s;
        if (found[sp.key] !== undefined) return;
        let v;
        if (sp.port) v = parseInt((/PORT(\d+)/.exec(text) || [])[1], 10);
        else if (sp.omni) v = /^-?[\d.]+f?$/.test(text) || /Omniwheel::/.test(text) ? this.resolveWheelDiameter(text) : NaN;
        else v = /^-?\.?\d[\d.]*f?$/.test(text) ? parseFloat(text) / (sp.scale || 1) : NaN;
        if (isFinite(v)) found[sp.key] = Number(v.toFixed(3));
      };
      for (const file of candidates) {
        const code = files[file];
        if (typeof code !== "string") continue;
        map.calls.forEach(([regex, fields]) => {
          const args = this._findCallArgs(code, new RegExp(regex.source, regex.flags));
          if (args) Object.keys(fields).forEach((i) => args[i] && read(fields[i], args[i].text));
        });
        Object.entries(map.vars).forEach(([name, s]) => { const m = this._varRegex(name).exec(code); if (m) read(s, m[2]); });
      }
      return found;
    }

    // -------------------------------------------------------------
    // Extract Autonomous Routines from src/autons.cpp (with main.cpp & RW selector awareness)
    // -------------------------------------------------------------
    getAutonRoutines() {
      let code = this.getFile("src/autons.cpp") || this.getFile("autons.cpp");
      let usingMainFallback = false;
      if (!code || !code.trim()) {
        const mainCode = this.getFile("src/main.cpp") || this.getFile("main.cpp");
        if (mainCode && mainCode.trim()) {
          code = mainCode;
          usingMainFallback = true;
        }
      }
      if (!code || !code.trim()) return [{ name: "autonomous", body: "" }];

      const allFunctions = [];
      const fnHeaderRegex = /void\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)\s*\{/g;
      let match;

      while ((match = fnHeaderRegex.exec(code)) !== null) {
        const name = match[1];
        const paramsRaw = (match[2] || "").trim();
        const hasParams = paramsRaw.length > 0 && paramsRaw !== "void";
        const startBodyIdx = fnHeaderRegex.lastIndex;

        let depth = 1;
        let endBodyIdx = startBodyIdx;
        let inString = false;
        let strQuote = "";
        let inSingleLineComment = false;
        let inMultiLineComment = false;

        for (let i = startBodyIdx; i < code.length; i++) {
          const char = code[i];
          const prevChar = i > startBodyIdx ? code[i - 1] : "";
          const nextChar = i < code.length - 1 ? code[i + 1] : "";

          if (inSingleLineComment) {
            if (char === "\n") inSingleLineComment = false;
            continue;
          }
          if (inMultiLineComment) {
            if (char === "/" && prevChar === "*") inMultiLineComment = false;
            continue;
          }
          if (inString) {
            if (char === strQuote && prevChar !== "\\") inString = false;
            continue;
          }

          if (char === "/" && nextChar === "/") {
            inSingleLineComment = true;
            i++;
            continue;
          }
          if (char === "/" && nextChar === "*") {
            inMultiLineComment = true;
            i++;
            continue;
          }
          if (char === '"' || char === "'") {
            inString = true;
            strQuote = char;
            continue;
          }

          if (char === "{") {
            depth++;
          } else if (char === "}") {
            depth--;
            if (depth === 0) {
              endBodyIdx = i;
              fnHeaderRegex.lastIndex = i + 1;
              break;
            }
          }
        }

        const body = code.substring(startBodyIdx, endBodyIdx);
        allFunctions.push({ name, paramsRaw, hasParams, body });
      }

      const NON_AUTON_HELPERS = new Set([
        "initialize", "disabled", "competition_initialize", "opcontrol", "usercontrol",
        "pre_auton", "main", "default_constants", "odom_constants",
        "displayautonselector", "drawautonselector", "drawselector", "autonselector",
        "auton_selector", "selectauton", "cycleauton", "nextauton", "prevauton",
        "screen_callback", "on_center_button", "calibrateimu", "calibrate"
      ]);
      const isUiOrSelectorHelper = (fn) => {
        const lname = fn.name.toLowerCase();
        if (NON_AUTON_HELPERS.has(lname)) return true;
        if (usingMainFallback && lname !== "autonomous" && !/auton|skills|solo|awp|rush|neg|pos|red|blue|left|right|match|elims|qual/i.test(lname)) {
          return true;
        }
        if (/(?:selector|screen|display|draw|gui|lvgl|lcd|menu|constants)/i.test(lname) && !/\b(?:moveToPoint|moveToPose|turnToHeading|turnToAngle|pid_odom_set|pid_drive_set|drive_to_point|boomerang|setPose|setOdom)\s*\(/.test(fn.body)) {
          return true;
        }
        return false;
      };

      // Exclude parameterized helpers and UI/selector helper functions when autonomous routines exist
      const zeroParamRoutines = allFunctions.filter((fn) => !fn.hasParams && !isUiOrSelectorHelper(fn));
      const selectorInfo = this.detectAutonSelectorInfo(this.project?.files);
      let candidateList = zeroParamRoutines.length > 0 ? zeroParamRoutines : allFunctions.filter((fn) => !isUiOrSelectorHelper(fn));
      if (candidateList.length === 0) {
        candidateList = allFunctions;
      }

      // If main.cpp fallback only has `void autonomous()` calling a routine in another file, check if selector routes exist
      if (selectorInfo && selectorInfo.routes && selectorInfo.routes.length > 0) {
        const orderMap = new Map();
        selectorInfo.routes.forEach((r, idx) => orderMap.set(r.fnName.toLowerCase(), idx));
        candidateList.sort((a, b) => {
          const ia = orderMap.has(a.name.toLowerCase()) ? orderMap.get(a.name.toLowerCase()) : 9999;
          const ib = orderMap.has(b.name.toLowerCase()) ? orderMap.get(b.name.toLowerCase()) : 9999;
          return ia - ib;
        });
      }

      const routines = candidateList.map((fn) => ({
        name: fn.name,
        body: fn.body,
      }));

      if (routines.length === 0) {
        routines.push({
          name: "autonomous",
          body: usingMainFallback ? "" : code,
        });
      }
      return routines;
    }

    _emitBody(p, indent, lib) {
      const code = window.PlannerApp?.emitRoutineBody
        ? window.PlannerApp.emitRoutineBody(p.pose, p.actions, indent, lib)
        : global.AutonCodegen.emitRoutineBody(p.pose, p.actions, { lib, indent });
      // The stock piston is "clamp" in older projects and "clamp_piston" in newer ones: use this project's
      const text = Object.values(this.project?.files || {}).join("\n");
      const declares = (name) => new RegExp(`\\b(?:DigitalOut|Piston|digital_out|pneumatics)\\s*&?\\s+${name}\\b`).test(text);
      const [from, to] = declares("clamp_piston") ? ["clamp", "clamp_piston"] : ["clamp_piston", "clamp"];
      return !declares(from) && declares(to) ? code.replace(new RegExp(`\\b${from}(?=\\s*\\.)`, "g"), to) : code;
    }

    _emitFlags(code) {
      let conditions = window.PlannerApp?.getConditions?.();
      if (!conditions) {
        try { conditions = JSON.parse(localStorage.getItem("lemlib_conditions") || "[]"); } catch (_) { conditions = []; }
      }
      // Skip flags the project already declares in another file
      const elsewhere = Object.entries(this.project?.files || {}).filter(([f]) => f !== "src/autons.cpp" && f !== this.project.autonSourceFile).map(([, c]) => c).join("\n");
      conditions = (Array.isArray(conditions) ? conditions : []).filter((c) => !new RegExp(`\\bbool\\s+${String(c.name).replace(/\W/g, "")}\\b`).test(elsewhere));
      const flags = global.AutonCodegen.emitConditionFlags(conditions, code);
      return flags ? `// Flags used by if and loop blocks: set these from your sensors\n${flags}\n` : "";
    }

    routineFunctionNames(plannerPaths) {
      return global.AutonCodegen.routineNames(plannerPaths, { lower: true });
    }

    // Generate C++ code string from visual planner paths
    generateAutonCppCode(plannerPaths, indent = "    ", library = null) {
      if (!plannerPaths || plannerPaths.length === 0) return "";
      const lib = normalizeLibId(library || this.getProjectLibrary());
      const labels = { lemlib: "LemLib", ez_template: "EZ-Template", rw_template: "RW-Template", jar_template: "JAR-Template" };
      const includes = {
        lemlib: `#include "main.h"\n#include "robot-config.h"\n#include "subsystems.hpp"\n`,
        ez_template: `#include "main.h"\n#include "robot-config.h"\n#include "subsystems.hpp"\n`,
        rw_template: `#include "vex.h"\n#include "motor-control.h"\n`,
        jar_template: `#include "vex.h"\n\nusing namespace vex;\n`,
      };
      const names = this.routineFunctionNames(plannerPaths);
      const bodies = plannerPaths.map((p, i) =>
        `${p.name && p.name !== names[i] ? `// ${String(p.name).replace(/\s+/g, " ").replace(/\\+$/, "")}\n` : ""}void ${names[i]}() {\n${this._emitBody(p, indent, lib)}}\n`).join("\n");
      return `// autons.cpp - Autonomous routines (${labels[lib]}), generated by the path planner\n${includes[lib]}\n${this._emitFlags(bodies)}${bodies}`;
    }

    // After routines are renamed or removed, point the competition file at the ones that exist.
    syncRoutineReferences(names, selected = names[0]) {
      const files = this.project?.files;
      const main = this.resolvePath("src/main.cpp");
      if (!files || typeof files[main] !== "string") return;
      const code = this.updateRoutineReferences(files, main, names, selected);
      if (code !== files[main]) {
        this.createVersionSnapshot(main, "before_blocks_sync", "Before updating the routine list");
        this._setGeneratedFile(main, code);
      }
    }

    // Returns the competition file's code with its extern lines, selector entries and call updated
    updateRoutineReferences(files, main, names, selected = names[0]) {
      let code = files[main];
      if (!names.length) return code;
      const all = Object.entries(files).filter(([f]) => /\.(?:cpp|c|cc)$/i.test(f)).map(([, c]) => c).join("\n");
      const defined = (fn) => new RegExp(`\\bvoid\\s+${fn}\\s*\\(\\s*(?:void)?\\s*\\)\\s*\\{`).test(all);
      const externRe = /^[ \t]*extern\s+void\s+(\w+)\s*\(\s*(?:void)?\s*\)\s*;[^\n]*\n/gm;
      const declared = [...code.matchAll(externRe)].map((m) => m[1]);
      if (!declared.length) return code;
      const missing = declared.filter((fn) => !defined(fn));
      const fresh = names.filter((fn) => !declared.includes(fn));
      if (!missing.length && !fresh.length) return code;

      let placed = false;
      code = code.replace(externRe, (line, fn) => {
        const keep = missing.includes(fn) ? "" : line;
        if (placed) return keep;
        placed = true;
        return fresh.map((f) => `extern void ${f}();\n`).join("") + keep;
      });
      // RW-Template lists every routine in its selector
      const addRe = /^([ \t]*)addAuton\s*\(\s*"[^"]*"\s*,\s*(\w+)\s*\)\s*;[^\n]*\n/gm;
      let listed = false;
      code = code.replace(addRe, (line, ind, fn) => {
        const keep = missing.includes(fn) ? "" : line;
        if (listed) return keep;
        listed = true;
        return fresh.map((f) => `${ind}addAuton("${f}", ${f});\n`).join("") + keep;
      });
      missing.forEach((fn) => { code = code.replace(new RegExp(`^([ \\t]*)${fn}\\s*\\(\\s*\\)\\s*;`, "gm"), `$1${names.includes(selected) ? selected : names[0]}();`); });
      return code;
    }

    // Check if the visual blocks code differs from existing src/autons.cpp
    hasCodeDifference(plannerPaths, indent = "    ") {
      const currentCode = this.getFile("src/autons.cpp") || "";
      const generatedCode = this.generateAutonCppCode(plannerPaths, indent);

      const normalize = (s) => s.replace(/\s+/g, " ").trim();
      return normalize(currentCode) !== normalize(generatedCode);
    }

    // Smart Merge of visual planner paths into src/autons.cpp
    mergePlannerIntoAutonCpp(plannerPaths, mode = "replace", indent = "    ", options = {}) {
      if (mode === "keep") return this.getFile("src/autons.cpp");

      const lib = normalizeLibId(options.library || this.getProjectLibrary());
      const existing = this.getFile("src/autons.cpp") || "";
      if (existing.trim().length > 0) {
        this.createVersionSnapshot(
          "src/autons.cpp",
          mode === "replace" ? "blocks_merge" : "blocks_append",
          `Preserved Raw C++ before Blocks ${mode === "replace" ? "Replace" : "Append"}`
        );
      }

      const generated = this.generateAutonCppCode(plannerPaths, indent, lib);
      if (mode === "replace") {
        let finalCode = generated;
        // Preserve RW-Template / custom selector helper blocks & extra #includes if present in existing autons.cpp
        if (existing && /\b(?:current_auton_selection|auton_selection|autonSelector|drawAutonSelector|displayAutonSelector|runAuton|auton-selector)\b/.test(existing)) {
          const existingIncludes = existing.match(/^\s*#include\s+[<"][^>"]+[>"]/gm) || [];
          const missingIncludes = existingIncludes.filter((inc) => !finalCode.includes(inc.trim()));
          if (missingIncludes.length > 0) {
            finalCode = finalCode.replace(/(#include\s+[<"][^>"]+[>"]\s*\n+)/, `$1${missingIncludes.join("\n")}\n`);
          }
          // Preserve any selector helper function (`displayAutonSelector`, `runAuton`, `autonSelector`) that isn't a planner routine
          const routineNamesLower = new Set(this.routineFunctionNames(plannerPaths));
          const helperRegex = /void\s+([a-zA-Z0-9_]+)\s*\([^)]*\)\s*\{/g;
          let hm;
          const preservedHelpers = [];
          while ((hm = helperRegex.exec(existing)) !== null) {
            const hName = hm[1];
            const startIdx = hm.index;
            let depth = 1;
            let i = helperRegex.lastIndex;
            for (; i < existing.length && depth > 0; i++) {
              if (existing[i] === "{") depth++;
              else if (existing[i] === "}") depth--;
            }
            if (!routineNamesLower.has(hName.toLowerCase()) && /selector|switch\s*\(/i.test(existing.substring(startIdx, i))) {
              preservedHelpers.push(existing.substring(startIdx, i));
            }
            helperRegex.lastIndex = i;
          }
          if (preservedHelpers.length > 0) {
            finalCode += `\n// Preserved Auton Selector Helpers\n` + preservedHelpers.join("\n\n") + "\n";
          }
        }
        this.setFile("src/autons.cpp", finalCode);
        const names = this.routineFunctionNames(plannerPaths);
        this.syncRoutineReferences(names, names[Math.max(0, plannerPaths.findIndex((p) => p.id && p.id === window.PlannerApp?.getActivePathId?.()))]);
        if (this.project) {
          this.project.lastAutonEditor = "blocks";
          this.project.rawCppPreserved = false;
        }
        return finalCode;
      }

      if (mode === "append") {
        const existingRoutines = this.getAutonRoutines();
        const existingNames = new Set(existingRoutines.map(r => r.name.toLowerCase()));

        const names = this.routineFunctionNames(plannerPaths);
        let appendBodies = "";
        plannerPaths.forEach((p, idx) => {
          if (existingNames.has(names[idx].toLowerCase())) return;
          appendBodies += `\n// ${p.name || names[idx]}\nvoid ${names[idx]}() {\n${this._emitBody(p, indent, lib)}}\n`;
        });
        const flags = this._emitFlags(appendBodies).replace(/^static bool (\w+)[^\n]*\n/gm, (l, n) => (new RegExp(`\\bbool\\s+${n}\\b`).test(existing) ? "" : l));
        if (/^static bool/m.test(flags)) appendBodies = "\n" + flags.trimEnd() + "\n" + appendBodies;

        const merged = existing + (appendBodies ? "\n" + appendBodies : "");
        this.setFile("src/autons.cpp", merged);
        this.syncRoutineReferences(this.getAutonRoutines().map((r) => r.name));
        if (this.project) {
          this.project.lastAutonEditor = "blocks";
          this.project.rawCppPreserved = false;
        }
        return merged;
      }

      return generated;
    }

    // Synchronize visual planner paths into src/autons.cpp safely
    updateAutonCppFromPlanner(plannerPaths, indent = "    ", options = {}) {
      const existing = this.getFile("src/autons.cpp") || "";
      const hasDiff = this.hasCodeDifference(plannerPaths, indent);

      if (hasDiff && existing.trim().length > 0) {
        // ALWAYS snapshot raw C++ before any sync or replacement
        this.createVersionSnapshot(
          "src/autons.cpp",
          "before_blocks_sync",
          "Preserved Raw C++ (Before Blocks Sync)"
        );

        // Safeguard: do not silently overwrite raw C++ if last editor was the IDE and not forced
        if (!options.force && (this.project?.lastAutonEditor === "ide" || this.project?.rawCppPreserved)) {
          console.log("Preserving raw C++ code from IDE; version snapshotted. Not overwriting automatically.");
          if (this.project) this.project.rawCppPreserved = true;
          return existing;
        }
      }

      return this.mergePlannerIntoAutonCpp(plannerPaths, options.mode || "replace", indent, options);
    }

    // -------------------------------------------------------------
    // Comprehensive Multi-File C++ Syntax Analysis & Diagnostics Engine
    // -------------------------------------------------------------
    analyzeCodeDiagnostics(fileName, content, declaredSymbols = null) {
      const errors = [];
      const warnings = [];
      if (!content || typeof content !== "string") return { errors, warnings };

      const lines = content.split("\n");
      let inBlockComment = false;
      let blockCommentStartLine = 0;

      // Symbol set for variables, devices, and types across LemLib, EZ-Template, RW-Template, JAR-Template
      const symbolSet = declaredSymbols || new Set([
        ...(this.symbols?.motors || []).map(m => m.name),
        ...(this.symbols?.pistons || []).map(p => p.name),
        ...(this.symbols?.sensors || []).map(s => s.name),
        ...(this.symbols?.chassis || []).map(c => c.name),
        ...(this.symbols?.functions || []).map(f => f.name),
        "chassis", "pros", "lemlib", "ez", "vex", "delay", "wait", "printf",
        "Brain", "Controller", "Controller1", "Master", "Inertial",
        "intake", "clamp", "clamp_piston", "limit_switch", "piston", "doinker", "lift",
        "left_motors", "right_motors", "LeftDrive", "RightDrive",
        "DRIVE_SPEED", "TURN_SPEED", "SWING_SPEED", "Competition"
      ]);

      const validTypesAndKeywords = new Set([
        "int", "double", "float", "bool", "char", "auto", "void", "uint8_t", "uint16_t", "uint32_t", "int8_t", "int16_t", "int32_t", "size_t",
        "return", "break", "continue", "goto", "using", "namespace", "typedef", "struct", "class", "enum", "union",
        "if", "else", "while", "for", "switch", "case", "default", "try", "catch", "public", "private", "protected",
        "const", "static", "volatile", "extern", "unsigned", "signed", "inline", "virtual", "override", "constexpr",
        "pros", "lemlib", "ez", "vex", "chassis", "Drive", "Chassis", "Motor", "ADIPiston", "Imu", "Distance", "Optical", "Rotation", "Controller",
        "ControllerSettings", "Drivetrain", "OdomSensors", "TrackingWheel", "Pose"
      ]);

      // Global bracket stack to detect nesting mismatches across block structures
      const globalBracketStack = [];
      let statementBuffer = "";
      let statementStartLine = 0;
      // Missing-semicolon tracking inside code blocks: the statement so far, and the last
      // line that looked finished but had no ';' (confirmed by what the next line starts with).
      let blockStatement = "";
      let unterminated = null;

      lines.forEach((rawLine, idx) => {
        const lineNum = idx + 1;
        let line = rawLine.trim();

        // 1. Handle block comments /* ... */
        if (inBlockComment) {
          if (line.includes("*/")) {
            inBlockComment = false;
            line = line.substring(line.indexOf("*/") + 2).trim();
          } else {
            return;
          }
        }

        if (line.includes("/*")) {
          const commentStartIdx = line.indexOf("/*");
          const commentEndIdx = line.indexOf("*/", commentStartIdx + 2);
          if (commentEndIdx !== -1) {
            line = (line.substring(0, commentStartIdx) + " " + line.substring(commentEndIdx + 2)).trim();
          } else {
            inBlockComment = true;
            blockCommentStartLine = lineNum;
            line = line.substring(0, commentStartIdx).trim();
          }
        }

        // Strip inline comments //
        let codePart = line;
        if (codePart.includes("//")) {
          codePart = codePart.substring(0, codePart.indexOf("//")).trim();
        }

        if (!codePart) return;

        // 2. Pre-processor Directives (#include, #define, #pragma, etc.)
        if (codePart.startsWith("#")) {
          if (codePart.startsWith("#include")) {
            const matchInc = codePart.match(/#include\s+([<"][^>"]+[>"])/);
            if (!matchInc) {
              errors.push({
                file: fileName,
                line: lineNum,
                message: `SyntaxError: #include filename must be enclosed in <...> or "..." (got '${codePart}')`,
              });
            }
          } else if (codePart === "#define" || /^#define\s*$/.test(codePart)) {
            errors.push({
              file: fileName,
              line: lineNum,
              message: `SyntaxError: Expected macro name after #define`,
            });
          }
          return;
        }

        // 3. String literal validation & string stripping (supports raw strings R"(...)" & escaped quotes)
        let codeWithoutStrings = "";
        let inString = false;
        let stringQuote = "";

        for (let i = 0; i < codePart.length; i++) {
          const ch = codePart[i];
          const prevCh = i > 0 ? codePart[i - 1] : "";
          const nextCh = i + 1 < codePart.length ? codePart[i + 1] : "";

          if (inString) {
            const escaped = prevCh === "\\" && (i < 2 || codePart[i - 2] !== "\\");
            if (ch === stringQuote && !escaped) {
              inString = false;
            }
          } else {
            if (ch === "R" && nextCh === '"' && codePart.indexOf("(", i + 2) !== -1) {
              const rawEnd = codePart.indexOf(')"', i + 2);
              if (rawEnd !== -1) {
                i = rawEnd + 1;
                continue;
              }
            }
            if (ch === '"' || ch === "'") {
              inString = true;
              stringQuote = ch;
            } else {
              codeWithoutStrings += ch;
            }
          }
        }

        if (inString) {
          errors.push({
            file: fileName,
            line: lineNum,
            message: `SyntaxError: Unclosed string literal (${stringQuote})`,
          });
        }

        if (unterminated && /^[A-Za-z_}]/.test(codeWithoutStrings)) {
          errors.push({ file: fileName, line: unterminated.line, message: `Expected ';' after '${unterminated.text}'` });
          blockStatement = "";
        }
        unterminated = null;

        // 4. Bracket Nesting Stack & Matching ([{ }])
        const lineBracketStack = [];
        for (let i = 0; i < codeWithoutStrings.length; i++) {
          const c = codeWithoutStrings[i];
          if (c === "{" || c === "(" || c === "[") {
            const before = `${blockStatement} ${codeWithoutStrings.slice(0, i)}`.trim();
            const isCode = c === "{" && /(\)|\b(?:else|do|try|const|noexcept|override))$/.test(before);
            const item = { char: c, line: lineNum, isCode };
            lineBracketStack.push(item);
            globalBracketStack.push(item);
          } else if (c === "}" || c === ")" || c === "]") {
            const expectedChar = c === "}" ? "{" : c === ")" ? "(" : "[";

            if (lineBracketStack.length > 0) {
              const top = lineBracketStack.pop();
              if (top.char !== expectedChar) {
                errors.push({
                  file: fileName,
                  line: lineNum,
                  message: `SyntaxError: Mismatched bracket '${c}' (expected '${top.char === "{" ? "}" : top.char === "(" ? ")" : "]"}' to close '${top.char}')`,
                });
              }
            }

            if (globalBracketStack.length > 0) {
              const topG = globalBracketStack.pop();
              if (topG.char !== expectedChar && lineBracketStack.length === 0) {
                if (topG.line !== lineNum) {
                  errors.push({
                    file: fileName,
                    line: lineNum,
                    message: `SyntaxError: Mismatched bracket '${c}' (opened '${topG.char}' at line ${topG.line})`,
                  });
                }
              }
            } else {
              errors.push({
                file: fileName,
                line: lineNum,
                message: `SyntaxError: Unexpected closing bracket '${c}' without matching opening bracket`,
              });
            }
          }
        }

        const isInsideParensOrBrackets = globalBracketStack.some(item => item.char === "(" || item.char === "[");
        const isForLoopHeader = /\bfor\s*\([^)]*$/.test(statementBuffer ? (statementBuffer + " " + codeWithoutStrings) : codeWithoutStrings);

        // If a statement terminates with ';' on this line but has unclosed parenthesis/bracket on this statement
        if (codeWithoutStrings.endsWith(";") && !isForLoopHeader) {
          if (lineBracketStack.length > 0) {
            const unclosed = lineBracketStack[lineBracketStack.length - 1];
            errors.push({
              file: fileName,
              line: lineNum,
              message: `SyntaxError: Unclosed '${unclosed.char}' before ';' in statement '${codePart}'`,
            });
          }
        }

        // 5. Check Double Operators & Syntax Typos
        if (/,,/.test(codeWithoutStrings)) {
          errors.push({
            file: fileName,
            line: lineNum,
            message: `SyntaxError: Unexpected consecutive commas ',,' in expression`,
          });
        }

        // 6. Check assignment operator '=' inside conditional if/while
        const ifCondMatch = codeWithoutStrings.match(/\b(if|while)\s*\(([^)]+)\)/);
        if (ifCondMatch) {
          const cond = ifCondMatch[2].trim();
          if (!cond) {
            errors.push({
              file: fileName,
              line: lineNum,
              message: `SyntaxError: Empty condition inside '${ifCondMatch[1]}()'`,
            });
          } else if (/\b[a-zA-Z0-9_]+\s*=\s*[^=!]/.test(cond) && !/==|<=|>=|!=/.test(cond)) {
            warnings.push({
              file: fileName,
              line: lineNum,
              message: `Warning: Single assignment '=' inside '${ifCondMatch[1]}' condition. Did you mean '=='?`,
            });
          }
        }

        // 7. Statement Completion & Syntax Validation
        const isControlStructure = /^(if|else|while|for|switch|case|default|try|catch|namespace|class|struct|enum|public|private|protected|typedef|using|template)\b/.test(codeWithoutStrings);
        const isFunctionOrLambda =
          /^(?:(?:inline|static|virtual|extern|explicit|friend|constexpr|consteval|constinit)\s+)*(?:[a-zA-Z0-9_:<>\*\&\s]+)\s+[a-zA-Z0-9_:<>]+\s*\([^)]*\)(?:\s*(?:const|override|final|noexcept))*\s*$/.test(codeWithoutStrings) ||
          /^~?[a-zA-Z0-9_]+\s*\([^)]*\)\s*(?::\s*.*)?$/.test(codeWithoutStrings) || // Constructor / Destructor / Initializer
          /\[[^\]]*\]\s*(?:\([^)]*\))?\s*(?:->\s*[a-zA-Z0-9_:<>\*\&]+)?\s*$/.test(codeWithoutStrings) || // Lambda
          /^[a-zA-Z0-9_:]+\s*\([^)]*\)\s*$/.test(codeWithoutStrings); // Direct function or macro call header
        const isMacroOrDirective = /^[A-Z0-9_]+\s*\([^)]*\)$/.test(codeWithoutStrings) || codePart.startsWith("#");
        const isChainedOrOperatorEnding = /[.+*\/=,&|!?:<>(^%~-]$/.test(codeWithoutStrings) || codeWithoutStrings.endsWith("::") || codeWithoutStrings.endsWith("->");

        const isLineEndingValid =
          codeWithoutStrings.endsWith(";") ||
          codeWithoutStrings.endsWith("{") ||
          codeWithoutStrings.endsWith("}") ||
          codeWithoutStrings.endsWith(":") ||
          codeWithoutStrings.endsWith(",") ||
          codeWithoutStrings.endsWith("\\") ||
          codeWithoutStrings.endsWith("(") ||
          codeWithoutStrings.endsWith("[") ||
          codeWithoutStrings.endsWith(")") ||
          codeWithoutStrings.endsWith(">") ||
          isChainedOrOperatorEnding ||
          isControlStructure ||
          isFunctionOrLambda ||
          isMacroOrDirective ||
          isInsideParensOrBrackets;

        if (!isControlStructure && !isLineEndingValid && !isFunctionOrLambda && !isMacroOrDirective && globalBracketStack.length === 0) {
          warnings.push({
            file: fileName,
            line: lineNum,
            message: `Linter hint: Statement may be missing ';' or continuing on next line: '${codePart}'`,
          });
          statementBuffer = "";
          statementStartLine = 0;
        }

        blockStatement = `${blockStatement} ${codeWithoutStrings}`.trim();
        const innermost = globalBracketStack[globalBracketStack.length - 1];
        if (/[;{}:]$/.test(codeWithoutStrings)) {
          blockStatement = "";
        } else if (
          innermost?.isCode && !isChainedOrOperatorEnding && !isMacroOrDirective && !/\\$/.test(codeWithoutStrings) &&
          !/^(?:\}\s*)?(?:if|else|while|for|switch|do|try|catch|template)\b/.test(blockStatement)
        ) {
          unterminated = { line: lineNum, text: codePart };
        } else if (/^(?:\}\s*)?(?:if|else|while|for|do)\b/.test(blockStatement) && !isInsideParensOrBrackets) {
          blockStatement = "";
        }

        // Accumulate multi-line statements cleanly (do not reset inside multi-line {...} arguments or lambdas)
        if (!statementBuffer) {
          statementStartLine = lineNum;
        }
        statementBuffer += (statementBuffer ? " " : "") + codeWithoutStrings;

        // When a statement finishes at ';' and we are not inside multi-line parens/brackets
        if (codeWithoutStrings.endsWith(";") && !isInsideParensOrBrackets) {
          const fullStmt = statementBuffer.replace(/;$/, "").trim();
          statementBuffer = "";
          statementStartLine = 0;

          if (fullStmt && !/^[)\]}\s]+$/.test(fullStmt)) {
            const isFunctionCall = /[a-zA-Z0-9_:<>]+\s*\(/.test(fullStmt);
            const isAssignmentOrOp = /=|\+=|-=|\*=|\/=|%=|\+\+|--|<<|>>/.test(fullStmt);
            const isReturnOrBreak = /^(return|break|continue|goto|using|typedef)\b/.test(fullStmt);
            const isDeclaration = /^(?:const\s+|static\s+|volatile\s+|extern\s+|unsigned\s+|signed\s+|inline\s+|constexpr\s+)*([a-zA-Z0-9_:<>\*\&]+)\s+([a-zA-Z0-9_]+)/.test(fullStmt);

            if (!isFunctionCall && !isAssignmentOrOp && !isReturnOrBreak && !isDeclaration) {
              const shortStmt = fullStmt.length > 45 ? fullStmt.slice(0, 42) + "..." : fullStmt;
              // Informational warning only; do not fail compilation for custom C++ templates/macros
              warnings.push({
                file: fileName,
                line: lineNum,
                message: `Linter notice: Could not deduce declaration signature for '${shortStmt}'`,
              });
            }
          }
        } else if ((codeWithoutStrings.endsWith("{") || codeWithoutStrings.endsWith("}")) && !isInsideParensOrBrackets) {
          // Only clear statement buffer at standalone top-level blocks outside parameter lists/lambdas
          if (globalBracketStack.length <= 1 || !/\(/.test(statementBuffer)) {
            statementBuffer = "";
            statementStartLine = 0;
          }
        }

        // 8. LemLib API Parameter Validation (Supports Pose overloads & coordinates)
        const mtPoint = codeWithoutStrings.match(/chassis\.moveToPoint\s*\(([^)]*)\)/);
        if (mtPoint && !mtPoint[1].includes("{")) {
          const args = mtPoint[1].split(",").map(a => a.trim()).filter(Boolean);
          if (args.length === 0) {
            warnings.push({
              file: fileName,
              line: lineNum,
              message: `Notice: chassis.moveToPoint requires target coordinates (x, y) or a LemLib Pose.`,
            });
          }
        }

        const mtPose = codeWithoutStrings.match(/chassis\.moveToPose\s*\(([^)]*)\)/);
        if (mtPose && !mtPose[1].includes("{")) {
          const args = mtPose[1].split(",").map(a => a.trim()).filter(Boolean);
          if (args.length === 0) {
            warnings.push({
              file: fileName,
              line: lineNum,
              message: `Notice: chassis.moveToPose requires target pose (x, y, theta) or LemLib Pose object.`,
            });
          }
        }

        const ttHeading = codeWithoutStrings.match(/chassis\.turnToHeading\s*\(([^)]*)\)/);
        if (ttHeading) {
          const args = ttHeading[1].split(",").map(a => a.trim()).filter(Boolean);
          if (args.length < 1) {
            warnings.push({
              file: fileName,
              line: lineNum,
              message: `Notice: chassis.turnToHeading expected heading angle argument theta.`,
            });
          }
        }

        const ttPoint = codeWithoutStrings.match(/chassis\.turnToPoint\s*\(([^)]*)\)/);
        if (ttPoint) {
          const args = ttPoint[1].split(",").map(a => a.trim()).filter(Boolean);
          if (args.length < 1) {
            warnings.push({
              file: fileName,
              line: lineNum,
              message: `Notice: chassis.turnToPoint expected target coordinates or Pose object.`,
            });
          }
        }

        const setPose = codeWithoutStrings.match(/chassis\.setPose\s*\(([^)]*)\)/);
        if (setPose) {
          const args = setPose[1].split(",").map(a => a.trim()).filter(Boolean);
          // LemLib supports: chassis.setPose(x, y, theta), chassis.setPose(pose), chassis.setPose({x, y, theta}), chassis.setPose(pose, radians)
          if (args.length === 0) {
            warnings.push({
              file: fileName,
              line: lineNum,
              message: `Notice: chassis.setPose requires at least 1 argument (Pose object or x, y, theta coordinates).`,
            });
          }
        }

        // LemLib method capitalization typos
        const typoMatch = codeWithoutStrings.match(/chassis\.(movetopoint|movetoPose|turntoheading|turntopoint|setpose)\s*\(/i);
        if (typoMatch) {
          const called = typoMatch[1];
          if (!["moveToPoint", "moveToPose", "turnToHeading", "turnToPoint", "setPose", "swingToPoint", "swingToHeading", "waitUntil", "waitUntilDone"].includes(called)) {
            warnings.push({
              file: fileName,
              line: lineNum,
              message: `Warning: Case typo in 'chassis.${called}'. LemLib API methods are camelCase`,
            });
          }
        }

        // 9. VEX V5 Smart Port Range Checks
        const motorPortMatch = codeWithoutStrings.match(/pros::Motor\s+[a-zA-Z0-9_]+\s*\(\s*(-?\d+)\s*/);
        if (motorPortMatch) {
          const port = parseInt(motorPortMatch[1], 10);
          const absPort = Math.abs(port);
          if (absPort < 1 || absPort > 21) {
            errors.push({
              file: fileName,
              line: lineNum,
              message: `SyntaxError: Invalid VEX V5 Smart Port ${port}. Smart ports must be between 1 and 21 (or negative for reversed)`,
            });
          }
        }

        // 10. Undefined Symbol Check (only flags `.` member access on undeclared variables; allows chassis, ez, vex, Brain, etc.)
        if (fileName.endsWith(".cpp") || fileName.endsWith(".c")) {
          const tokenMatch = codeWithoutStrings.match(/\b([a-zA-Z_][a-zA-Z0-9_]*)\.(move|spin|stop|set|set_value|get_value|moveToPoint|moveToPose|turnToHeading|odom_xyt_set|pid_odom_set|pid_drive_set|pid_turn_set|pid_swing_set|pid_wait|set_coordinates|drive_to_point|drive_to_pose|turn_to_angle|drive_distance)/);
          if (tokenMatch && tokenMatch[1]) {
            const varName = tokenMatch[1];
            if (!symbolSet.has(varName) && !validTypesAndKeywords.has(varName)) {
              warnings.push({
                file: fileName,
                line: lineNum,
                message: `'${varName}' was used but not explicitly declared in robot-config.h`,
              });
            }
          }
        }
      });

      // End-of-file checks
      if (inBlockComment) {
        errors.push({
          file: fileName,
          line: blockCommentStartLine || lines.length,
          message: `SyntaxError: Unclosed block comment '/*' starting at line ${blockCommentStartLine}`,
        });
      }

      if (globalBracketStack.length > 0) {
        globalBracketStack.forEach(unclosed => {
          const closingChar = unclosed.char === "{" ? "}" : unclosed.char === "(" ? ")" : "]";
          errors.push({
            file: fileName,
            line: unclosed.line,
            message: `SyntaxError: Unclosed bracket '${unclosed.char}' (expected matching '${closingChar}')`,
          });
        });
      }

      return { errors, warnings };
    }

    // -------------------------------------------------------------
    // Static checks across every project file. This is not a compiler: building needs the
    // ARM toolchain (`pros make` or VEXcode) on the user's computer.
    // -------------------------------------------------------------
    checkProject() {
      const startTime = performance.now();
      const files = this.project?.files || {};
      const fileNames = Object.keys(files);
      const lib = this.getProjectLibrary();
      const isVexcode = lib === "rw_template" || lib === "jar_template";
      const toolchainBanner = {
        lemlib: "PROS 4 + LemLib 0.5.6",
        ez_template: "PROS 4 + EZ-Template v3+",
        rw_template: "VEXcode V5 Pro + RW-Template",
        jar_template: "VEXcode V5 Pro + JAR-Template",
      }[lib] || "PROS 4 + LemLib";

      const logs = [];
      const errors = [];
      const warnings = [];

      logs.push(`Checking ${this.project?.name || "project"} (${toolchainBanner})`);
      logs.push("");

      const oldStarter = this.listOldStarterFiles();
      if (oldStarter.length) {
        warnings.push({ file: oldStarter[0], line: 1, message: `Old starter files that do not compile: ${oldStarter.join(", ")}. Choose Apply Starter to replace them (your current files are kept in version history).` });
      }

      // Verify essential headers and source files
      const hasHeaders = files["include/main.h"] || files["include/vex.h"] || Object.keys(files).some(f => f.endsWith(".h") || f.endsWith(".hpp"));
      const hasSrc = Object.keys(files).some(f => f.endsWith(".cpp") || f.endsWith(".c"));
      if (!hasHeaders) {
        warnings.push({
          file: isVexcode ? "include/vex.h" : "include/main.h",
          line: 1,
          message: `Standard project header (${isVexcode ? "include/vex.h" : "include/main.h"}) not found.`,
        });
      }
      if (!hasSrc) {
        warnings.push({
          file: "src/main.cpp",
          line: 1,
          message: `No C++ source files found in workspace. Add or import C++ source files.`,
        });
      }

      // Symbol references check across project
      this.indexVariables();
      const declaredSymbols = new Set([
        ...(this.symbols?.motors || []).map(m => m.name),
        ...(this.symbols?.pistons || []).map(p => p.name),
        ...(this.symbols?.sensors || []).map(s => s.name),
        ...(this.symbols?.chassis || []).map(c => c.name),
        ...(this.symbols?.functions || []).map(f => f.name),
        "chassis", "pros", "lemlib", "ez", "vex", "delay", "wait", "millis", "printf", "lcd", "battery", "master",
        "Brain", "Controller", "Controller1", "Inertial", "Competition",
        "intake", "clamp", "clamp_piston", "limit_switch", "doinker", "lift", "imu", "horiz_wheel", "vertical_wheel", "sensors",
        "left_motors", "right_motors", "LeftDrive", "RightDrive",
        "drivetrain", "lateral_controller", "angular_controller", "Pose", "AngularDirection", "DriveSide",
        "Motor", "MotorGroup", "Imu", "Rotation", "Distance", "Optical", "Gps", "Vision",
        "ADIEncoder", "ADIDigitalOut", "ADIDigitalIn", "Pneumatics", "Task", "Mutex",
        "E_CONTROLLER_MASTER", "E_CONTROLLER_ANALOG_LEFT_Y", "E_CONTROLLER_ANALOG_RIGHT_X",
        "E_CONTROLLER_DIGITAL_R1", "E_CONTROLLER_DIGITAL_R2", "E_CONTROLLER_DIGITAL_L1", "E_CONTROLLER_DIGITAL_L2"
      ]);

      // Scan all project source and header files for diagnostics (deduplicating alias mirrors)
      const aliasPairs = [
        ["autons.cpp", "src/autons.cpp"],
        ["main.cpp", "src/main.cpp"],
        ["main.h", "include/main.h"],
        ["vex.h", "include/vex.h"],
        ["robot-config.h", "include/robot-config.h"],
        ["robot-config.cpp", "src/robot-config.cpp"]
      ];
      const skipAliasSet = new Set();
      for (const [rootAlias, canonical] of aliasPairs) {
        if (files[canonical] !== undefined && files[rootAlias] !== undefined && files[canonical] === files[rootAlias]) {
          skipAliasSet.add(rootAlias);
        }
      }
      if (this.project?.autonSourceFile && files["src/autons.cpp"] !== undefined && files[this.project.autonSourceFile] === files["src/autons.cpp"] && this.project.autonSourceFile !== "src/autons.cpp") {
        skipAliasSet.add(this.project.autonSourceFile);
      }

      const cppFiles = fileNames.filter(f => !skipAliasSet.has(f) && (f.endsWith(".cpp") || f.endsWith(".c")));
      const projectFilesToScan = fileNames.filter(f => !skipAliasSet.has(f) && (f.endsWith(".cpp") || f.endsWith(".c") || f.endsWith(".h") || f.endsWith(".hpp")));

      projectFilesToScan.forEach(fileName => {
        const content = files[fileName];
        logs.push(`  ${fileName}`);
        if (!content || typeof content !== "string") return;

        const diag = this.analyzeCodeDiagnostics(fileName, content, declaredSymbols);
        errors.push(...diag.errors);
        warnings.push(...diag.warnings);
      });

      logs.push("");

      // Append detailed compiler diagnostics into build output logs (GCC/Clang format)
      if (errors.length > 0) {
        errors.forEach(err => {
          logs.push(`${err.file}:${err.line}:1: error: ${err.message}`);
        });
      }
      if (warnings.length > 0) {
        warnings.forEach(warn => {
          logs.push(`${warn.file}:${warn.line}:1: warning: ${warn.message}`);
        });
      }

      const success = errors.length === 0;
      const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
      const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

      if (errors.length || warnings.length) logs.push("");
      logs.push(success
        ? `No errors found in ${plural(projectFilesToScan.length, "file")} (${plural(warnings.length, "warning")}).`
        : `${plural(errors.length, "error")}, ${plural(warnings.length, "warning")}.`);
      if (success) {
        logs.push("");
        logs.push("This is a syntax and symbol check, not a build. To run on a robot:");
        logs.push(isVexcode
          ? "  1. Export the project and build it in VEXcode"
          : "  1. Export the project and run `pros make`");
        logs.push("  2. Attach the .bin from its bin/ folder in the Brain window, then Upload");
      }

      return { success, elapsed, logs: logs.join("\n"), errors, warnings };
    }

    async compressFiles(filesObj) {
      if (!filesObj || typeof filesObj !== "object" || Object.keys(filesObj).length === 0) return null;
      try {
        const jsonStr = JSON.stringify(filesObj);
        if (typeof CompressionStream !== "undefined") {
          const stream = new Blob([jsonStr]).stream().pipeThrough(new CompressionStream("gzip"));
          const response = new Response(stream);
          const blob = await response.blob();
          const arrayBuffer = await blob.arrayBuffer();
          const uint8 = new Uint8Array(arrayBuffer);
          let binary = "";
          const len = uint8.byteLength;
          for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(uint8[i]);
          }
          return btoa(binary);
        } else if (typeof JSZip !== "undefined") {
          const zip = new JSZip();
          for (const [path, content] of Object.entries(filesObj)) {
            zip.file(path, content);
          }
          return await zip.generateAsync({ type: "base64", compression: "DEFLATE" });
        }
      } catch (err) {
        console.warn("[ProjectManager] Compression error:", err);
      }
      return null;
    }

    async decompressFiles(compressedStr) {
      if (!compressedStr || typeof compressedStr !== "string") return null;
      try {
        if (typeof DecompressionStream !== "undefined") {
          try {
            const binStr = atob(compressedStr);
            const bytes = new Uint8Array(binStr.length);
            for (let i = 0; i < binStr.length; i++) {
              bytes[i] = binStr.charCodeAt(i);
            }
            const decompStream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
            const decompText = await new Response(decompStream).text();
            const parsed = JSON.parse(decompText);
            if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
              return parsed;
            }
          } catch (_) {}
        }
        if (typeof JSZip !== "undefined") {
          const zip = new JSZip();
          const loadedZip = await zip.loadAsync(compressedStr, { base64: true });
          const filesMap = {};
          for (const [path, fileObj] of Object.entries(loadedZip.files)) {
            if (!fileObj.dir) {
              filesMap[path] = await fileObj.async("text");
            }
          }
          if (Object.keys(filesMap).length > 0) return filesMap;
        }
      } catch (err) {
        console.warn("[ProjectManager] Decompression error:", err);
      }
      return null;
    }

    // -------------------------------------------------------------
    // Cloud Sync (Server & Firebase Firestore Dual-Cloud Integration)
    // -------------------------------------------------------------
    async saveToCloud(onProgress = null, onlyChanges = true) {
      if (typeof window !== "undefined" && window.SessionGuard && !window.SessionGuard.isInstanceActive()) {
        console.warn("[ProjectManager] Save aborted: Instance is deactivated by single-instance session guard.");
        return false;
      }
      if (!this.project) return false;
      const user = window.currentGoogleUser();
      const uid = user?.uid || "";
      const email = user?.email || "";

      if (!uid && !email) {
        throw new Error("Sign in with Google first to save to your account.");
      }
      // Never overwrite an account's project before deciding which copy to keep
      if (!window.LocalWork.isOwnedBy(uid)) {
        await this.loadFromCloud(false);
        if (!window.LocalWork.isOwnedBy(uid)) return false;
      }

      // Check if full sync is required (e.g. newly imported or forced)
      const needsFullSync = !this.project.cloudSynced || !onlyChanges;
      const hasChanges = this.isDirty || (this.changedFiles && this.changedFiles.size > 0);
      if (!needsFullSync && !hasChanges) {
        if (typeof onProgress === "function") {
          onProgress(0, 0, this.formatSavingProgress(0, 0));
        }
        return true;
      }

      const isDelta = !needsFullSync && this.changedFiles && this.changedFiles.size > 0;
      const totalBytes = isDelta ? this.getChangedSizeBytes() : this.getProjectSizeBytes();
      const emit = (curr) => {
        const clamped = Math.min(curr, totalBytes);
        if (typeof onProgress === "function") {
          try {
            onProgress(clamped, totalBytes, this.formatSavingProgress(clamped, totalBytes));
          } catch (e) {
            console.error("Cloud progress error:", e);
          }
        }
      };

      emit(Math.max(1, Math.round(totalBytes * 0.25)));

      const now = Date.now();
      this.project.updatedAt = now;
      this.project.isDefault = false;

      // Automatically sync project to user's Google Drive as the primary cloud persistence
      if (typeof window !== "undefined" && window.GoogleDriveSync) {
        try {
          await window.GoogleDriveSync.saveProject(this.project);
          console.log(`[ProjectManager] Auto-saved project to Google Drive: "${this.project.name}"`);
        } catch (gErr) {
          console.warn("[ProjectManager] Background Google Drive save notice:", gErr.message);
        }
      }

      // 1. Prepare clean files & compressed payload
      const cleanFiles = this.cleanFilesForFirestore(this.project.files || {});
      const compressedPayload = await this.compressFiles(cleanFiles);

      // Primary source files (src/* and non-library headers)
      const primaryFiles = {};
      for (const [p, c] of Object.entries(cleanFiles)) {
        if (p.startsWith("src/") || (p.startsWith("include/") && !p.startsWith("include/pros/") && !p.startsWith("include/lemlib/"))) {
          primaryFiles[p] = c;
        }
      }
      if (Object.keys(primaryFiles).length === 0) {
        let sizeAccum = 0;
        for (const [p, c] of Object.entries(cleanFiles)) {
          if (sizeAccum + c.length < 50 * 1024) {
            primaryFiles[p] = c;
            sizeAccum += c.length;
          }
        }
      }

      const totalFilesJsonSize = JSON.stringify(cleanFiles).length;
      const filesField = totalFilesJsonSize < 350 * 1024 ? cleanFiles : primaryFiles;

      // 2. Persist to Server Cloud Store if available
      try {
        const srvUrl = getApiUrl("/api/project");
        if (srvUrl) {
          const payloadProject = { ...this.project, versions: this.versions || {} };
          const resp = await window.apiFetch(srvUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              uid: uid,
              email: email,
              project: payloadProject
            })
          });
          if (resp.ok) {
            console.log(`[ProjectManager] Saved project to server cloud store: "${this.project.name}"`);
          }
        }
      } catch (srvErr) {
        // Non-blocking server save warning
      }

      emit(Math.round(totalBytes * 0.55));

      // 3. Persist to Firebase Firestore
      if (typeof firebase !== "undefined" && firebase.firestore && user) {
        try {
          const db = firebase.firestore();
          const projectRef = db.collection("users").doc(user.uid).collection("data").doc("active_project");

          const docPayload = {
            name: this.project.name || "Override_LemLib_Bot",
            library: this.getProjectLibrary(),
            version: this.project.version || "1.0.0",
            target: this.project.target || "v5",
            kernel: this.project.kernel || "4.1.0",
            lemlibVersion: this.project.lemlibVersion || "0.5.6",
            activeAuton: this.project.activeAuton || "red_rush_auton",
            updatedAt: now,
            authorEmail: user.email || email,
            isDefault: false,
            importedProject: Boolean(this.project.importedProject),
            lastAutonEditor: this.project.lastAutonEditor || "blocks",
            rawCppPreserved: Boolean(this.project.rawCppPreserved),
            subprojectFolder: this.project.subprojectFolder || "",
            autonSourceFile: this.project.autonSourceFile || "",
            totalFiles: Object.keys(cleanFiles).length,
            files: (totalFilesJsonSize < 200 * 1024 && (!compressedPayload || compressedPayload.length < 500000)) ? cleanFiles : primaryFiles,
            chunkCount: 0,
            isChunked: false,
            versions: this.versions || {}
          };

          const MAX_DOC_PROPERTY_CHARS = 600000;
          if (compressedPayload && compressedPayload.length > MAX_DOC_PROPERTY_CHARS) {
            // Split into safe subcollection chunks to guarantee never exceeding Firestore 1MB document limit
            const CHUNK_SIZE = 400000;
            const chunkCount = Math.ceil(compressedPayload.length / CHUNK_SIZE);
            docPayload.compressedFiles = null;
            docPayload.chunkCount = chunkCount;
            docPayload.isChunked = true;

            const chunksColl = projectRef.collection("chunks");
            const chunkPromises = [];
            for (let i = 0; i < chunkCount; i++) {
              const chunkStr = compressedPayload.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
              chunkPromises.push(chunksColl.doc(`chunk_${i}`).set({
                chunkIndex: i,
                totalChunks: chunkCount,
                data: chunkStr,
                updatedAt: now
              }));
            }
            await Promise.all(chunkPromises);
          } else if (compressedPayload) {
            docPayload.compressedFiles = compressedPayload;
            docPayload.chunkCount = 0;
            docPayload.isChunked = false;
          }

          await projectRef.set(docPayload, { merge: true });
          console.log(`[ProjectManager] Firestore saved: "${this.project.name}" (${Object.keys(cleanFiles).length} files, chunked: ${Boolean(docPayload.isChunked)})`);
        } catch (fsErr) {
          console.warn("[ProjectManager] Firestore save notice:", fsErr);
        }
      }

      emit(Math.round(totalBytes * 0.85));

      this.changedFiles.clear();
      this.markDirty(false);
      this.recordSavedBaseline();
      this.project.cloudSynced = true;
      await this.saveLocal(false);
      emit(totalBytes);
      return true;
    }

    // True when this browser holds something the user made. isDefaultProject() can't tell, because opening
    // the planner already rewrites src/autons.cpp.
    hasOwnWork() {
      if (!this.project) return false;
      if (!this.hasOnlyStarterFiles()) return true;
      if (!this._routinesBelongToPlanner()) return true;
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem("vex-lemlib-path-v1")) || {}; } catch (_) {}
      if (saved.edited !== undefined) return saved.edited;
      // Saved by an older version, which didn't record edits
      const starter = ["Red Rush Auton:6", "Blue Solo Awp:5", "Skills Auton:5"];
      return (saved.paths || []).some((p) => p?.actions?.length > 0 && !starter.includes(`${p.name}:${p.actions.length}`));
    }

    // Saves everything in this browser as one file that Import can open again
    downloadBackup() {
      const data = { name: this.project?.name || "project", files: this.project?.files || {}, paths: this._plannerPaths() };
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      a.download = `${String(data.name).replace(/[^\w-]+/g, "_")}-backup.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    }

    // Replaces the account's copy with the project and routines in this browser
    async _keepLocalWork(uid) {
      window.LocalWork.claim(uid);
      if (!this.hasOwnWork()) return;
      await this.saveToCloud(null, false);
      if (!this._plannerPaths().length) return;
      const { paths, activePathId, bot } = JSON.parse(localStorage.getItem("vex-lemlib-path-v1"));
      const pathPayload = { version: 2, paths, activePathId, bot: bot || {}, updatedAt: new Date().toISOString() };
      const url = getApiUrl("/api/project");
      if (url) {
        await window.apiFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project: this.project, pathPayload })
        }).catch(() => {});
      }
      if (firebase.firestore) {
        await firebase.firestore().collection("users").doc(uid).collection("data").doc("path").set(pathPayload)
          .catch((err) => console.warn("[ProjectManager] Couldn't save routines to the account:", err));
      }
    }

    // Pages ask for this from several places at once, so they share one load
    loadFromCloud(force = false) {
      if (!this._cloudLoad) {
        this._cloudLoad = this._loadFromCloud(force).finally(() => { this._cloudLoad = null; });
      }
      return this._cloudLoad;
    }

    async _loadFromCloud(force) {
      // Ensure IndexedDB local project hydration completes before evaluating precedence
      await this.whenReady().catch(() => {});
      const user = window.currentGoogleUser();
      const uid = user?.uid || "";
      const email = user?.email || "";

      if (!uid) {
        if (force) throw new Error("Sign in with Google first to open the project in your account.");
        return null;
      }

      const owner = window.LocalWork.owner();
      const isOtherAccount = Boolean(owner) && owner !== uid;
      const isFirstSignIn = !owner;

      let candidateData = null;
      let candidateSource = "";
      this._accountUnreachable = false;

      // Helper to check if a loaded data is default template
      const checkCandidateDefault = (cand) => {
        if (!cand) return true;
        if (cand.isDefault === true) return true;
        const files = cand.files || {};
        const keys = Object.keys(files);
        const defaultKeys = Object.keys(DEFAULT_TEMPLATES);
        if (keys.length === 0) return true;
        if (keys.length === defaultKeys.length) {
          const isExactTemplates = defaultKeys.every(k => files[k] !== undefined && files[k] === DEFAULT_TEMPLATES[k]);
          if (isExactTemplates) return true;
        }
        return false;
      };

      // 1. Fetch from Server Cloud Store
      try {
        const params = new URLSearchParams();
        if (uid) params.set("uid", uid);
        if (email) params.set("email", email);
        const srvUrl = getApiUrl(`/api/project?${params.toString()}`);
        if (srvUrl) {
          const resp = await window.apiFetch(srvUrl);
          if (resp.ok) {
            const json = await resp.json();
            if (json.exists && json.project) {
              candidateData = json.project;
              candidateSource = "server";
            }
          }
        }
      } catch (err) {
        // Ignore server network errors
      }

      // 2. Check Firebase Firestore if signed in
      if (typeof firebase !== "undefined" && firebase.firestore && user) {
        try {
          const db = firebase.firestore();
          const projectRef = db.collection("users").doc(user.uid).collection("data").doc("active_project");
          const snap = await projectRef.get();
          if (snap.exists) {
            const fsData = snap.data();
            if (fsData.isChunked || (fsData.chunkCount && fsData.chunkCount > 0)) {
              try {
                const chunksSnap = await projectRef.collection("chunks").get();
                const chunkList = [];
                chunksSnap.forEach((cDoc) => {
                  const cData = cDoc.data();
                  if (cData) {
                    if (typeof cData.data === "string") {
                      chunkList.push({
                        idx: typeof cData.chunkIndex === "number" ? cData.chunkIndex : 0,
                        text: cData.data
                      });
                    } else if (cData.files) {
                      // Legacy chunk format compatibility
                      fsData.files = Object.assign(fsData.files || {}, cData.files);
                    }
                  }
                });
                if (chunkList.length > 0) {
                  chunkList.sort((a, b) => a.idx - b.idx);
                  const fullCompressed = chunkList.map(c => c.text).join("");
                  const decompressed = await this.decompressFiles(fullCompressed);
                  if (decompressed && Object.keys(decompressed).length > 0) {
                    fsData.files = decompressed;
                  }
                }
              } catch (chunkErr) {
                console.warn("[ProjectManager] Error reading Firestore chunks:", chunkErr);
              }
            } else if (fsData.compressedFiles) {
              const decompressed = await this.decompressFiles(fsData.compressedFiles);
              if (decompressed && Object.keys(decompressed).length > 0) {
                fsData.files = decompressed;
              }
            }

            const fsTime = Number(fsData.updatedAt) || 0;
            const candTime = candidateData ? (Number(candidateData.updatedAt) || 0) : 0;
            const isFsDefault = checkCandidateDefault(fsData);
            const isCandDefault = checkCandidateDefault(candidateData);

            // Precedence rule: custom project always takes precedence over default. Otherwise newer wins.
            let useFs = false;
            if (!candidateData) {
              useFs = true;
            } else if (isCandDefault && !isFsDefault) {
              useFs = true;
            } else if (!isCandDefault && isFsDefault) {
              useFs = false;
            } else {
              useFs = (fsTime > candTime);
            }

            if (useFs) {
              candidateData = fsData;
              candidateSource = "firestore";
            }
          }
        } catch (fsErr) {
          console.warn("[ProjectManager] Firestore project load check warning:", fsErr);
          this._accountUnreachable = true;
        }
      }

      if (!candidateData) {
        if (this._accountUnreachable) return null;
        if (isFirstSignIn) {
          await this._keepLocalWork(uid);
        } else if (isOtherAccount) {
          this.initDefaultProject();
          window.LocalWork.claim(uid);
          await this.saveLocal(false);
          this.notifyListeners("load");
          return this.project;
        }
        return null;
      }

      let filesMap = candidateData.files;
      if (candidateData.compressedFiles && (!filesMap || Object.keys(filesMap).length <= Object.keys(DEFAULT_TEMPLATES).length)) {
        const decompressed = await this.decompressFiles(candidateData.compressedFiles);
        if (decompressed && Object.keys(decompressed).length > 0) {
          filesMap = decompressed;
        }
      }

      if (!filesMap || typeof filesMap !== "object" || Object.keys(filesMap).length === 0) {
        filesMap = { ...DEFAULT_TEMPLATES };
      }

      const cloudTime = Number(candidateData.updatedAt) || 0;
      const localTime = Number(this.project?.updatedAt) || 0;
      const isLocalDefault = this.isDefaultProject() || !this.hasOwnWork();
      const isCloudDefault = checkCandidateDefault(candidateData);

      // Precedence decisions on final load selection
      if (isFirstSignIn && this.hasOwnWork()) {
        const same = JSON.stringify(this.project?.files || {}) === JSON.stringify(filesMap);
        const keepLocal = isCloudDefault || (!same && confirm(
          `Your account already has a saved project, "${candidateData.name || "Untitled"}", and this browser has one too.\n\n` +
          "OK: keep this browser's project and replace the one in your account.\n" +
          "Cancel: open the one in your account. This browser's project is downloaded as a file first."));
        if (keepLocal) {
          await this._keepLocalWork(uid);
          return null;
        }
        if (!same) this.downloadBackup();
      } else if (!force && !isFirstSignIn && !isOtherAccount) {
        if (isLocalDefault) {
          // Local is default (lowest precedence) -> load cloud
          console.log("[ProjectManager] Local workspace is default (lowest precedence). Loading cloud project.");
        } else if (isCloudDefault) {
          // Cloud is default but local is custom -> Retain local custom project
          console.log("[ProjectManager] Cloud project is default template, but local workspace contains custom work. Retaining local.");
          return null;
        } else if (localTime > cloudTime) {
          // Both are custom -> newer wins
          console.log(`[ProjectManager] Retaining newer local project workspace (local: ${localTime} vs cloud: ${cloudTime})`);
          return null;
        }
      }

      const detectedCloudLib = normalizeLibId(candidateData.library || this.detectLibraryForFiles(filesMap));
      const selectorMeta = candidateData.autonSelector || this.detectAutonSelectorInfo(filesMap);

      window.LocalWork.claim(uid);
      this.project = {
        name: candidateData.name || "Override_LemLib_Bot",
        library: detectedCloudLib,
        version: candidateData.version || "1.0.0",
        target: candidateData.target || "v5",
        kernel: candidateData.kernel || "4.1.0",
        lemlibVersion: candidateData.lemlibVersion || "0.5.6",
        files: filesMap,
        activeAuton: candidateData.activeAuton || "red_rush_auton",
        updatedAt: cloudTime || Date.now(),
        cloudSynced: true,
        isDefault: isCloudDefault,
        importedProject: Boolean(candidateData.importedProject),
        lastAutonEditor: candidateData.lastAutonEditor || (candidateData.importedProject ? "ide" : "blocks"),
        rawCppPreserved: candidateData.rawCppPreserved !== undefined ? Boolean(candidateData.rawCppPreserved) : Boolean(candidateData.importedProject),
        subprojectFolder: candidateData.subprojectFolder || "",
        autonSourceFile: candidateData.autonSourceFile || "",
        autonSelector: selectorMeta
      };
      try {
        localStorage.setItem("vex_active_library", detectedCloudLib);
      } catch (_) {}

      if (candidateData.versions && typeof candidateData.versions === "object") {
        this.versions = candidateData.versions;
        // Enforce 50-version limit to prevent massive files in Google Drive
        for (const key in this.versions) {
          if (Array.isArray(this.versions[key])) {
            if (this.versions[key].length > 50) {
              this.versions[key].length = 50;
            }
          }
        }
        await idbPut("file_versions_history", this.versions).catch(() => {});
        this.updateVersionCountBadges();
      }

      this.markDirty(false);
      this.changedFiles.clear();
      await this.saveLocal(false);
      this.indexVariables();
      this.recordSavedBaseline();
      this.notifyListeners("load");
      console.log(`[ProjectManager] Loaded cloud project from ${candidateSource}: "${this.project.name}" (${Object.keys(filesMap).length} files)`);
      return this.project;
    }

    downloadFile(filename) {
      if (!this.project || !this.project.files || !this.project.files[filename]) return;
      const content = this.project.files[filename];
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename.includes("/") ? filename.split("/").pop() : filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    // Reads a project .zip (one exported here, or any PROS/VEXcode project folder) as { name, files }
    async readProjectZip(file) {
      if (typeof JSZip === "undefined") throw new Error("the zip reader did not load, check your connection");
      const zip = await JSZip.loadAsync(file);
      const files = {};
      for (const entry of Object.values(zip.files)) {
        if (!entry.dir && /(?:\.(?:cpp|c|cc|h|hh|hpp|pros|mk|md|txt|json|v5code)|makefile)$/i.test(entry.name)) files[entry.name] = await entry.async("string");
      }
      const clean = this.normalizeFiles(this.cleanFilesForFirestore(files));
      if (!Object.keys(clean).some((f) => /\.(?:cpp|c|cc)$/i.test(f))) throw new Error("it has no C++ files");
      const roots = new Set(Object.keys(files).map((f) => f.split("/")[0]));
      const root = [...roots][0];
      return { name: roots.size === 1 && !/^(?:src|include|custom)$/i.test(root) ? root : file.name.replace(/\.zip$/i, ""), files: clean };
    }

    exportProjectJson() {
      if (!this.project) return;
      const jsonStr = JSON.stringify(this.project, null, 2);
      const blob = new Blob([jsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${this.project.name || "Override_LemLib_Project"}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    // Event listener subscription
    addListener(fn) {
      if (typeof fn === "function") this.listeners.push(fn);
    }

    notifyListeners(reason = "update") {
      this.listeners.forEach(fn => {
        try { fn(this, reason); } catch (e) { console.error(e); }
      });
    }
  }

  // Singleton Instance
  global.ProjectManager = new ProjectManager();
  global.openVersionHistoryModal = function(file, verId) {
    if (global.ProjectManager) {
      global.ProjectManager.openVersionHistoryModal(file, verId);
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("storage", async (e) => {
      if (e.key === STORAGE_KEY_PROJECT && global.ProjectManager) {
        try {
          const raw = e.newValue;
          if (!raw) return;
          const parsed = JSON.parse(raw);
          const currentTimestamp = global.ProjectManager.project?.updatedAt || 0;
          const newTimestamp = parsed.updatedAt || 0;

          // Only adopt cross-tab storage change if it is strictly newer and this window is not dirty
          if (newTimestamp > currentTimestamp && !global.ProjectManager.isDirty) {
            if (parsed._idb) {
              await global.ProjectManager.initAsyncStorage();
            } else {
              global.ProjectManager.project = parsed;
              global.ProjectManager.recordSavedBaseline();
              global.ProjectManager.indexVariables();
              global.ProjectManager.notifyListeners("load");
            }
          }
        } catch (err) {
          console.warn("Storage sync event warning:", err);
        }
      }
    });
  }

  // =========================================================================
  // IMPORT LOADING SCREEN & BYTES SYNCED PROGRESS MODAL
  // =========================================================================
  const ImportProgressModal = {
    modalEl: null,

    _ensureDOM() {
      if (this.modalEl && document.body.contains(this.modalEl)) return;
      let existing = document.getElementById("importLoadingModal");
      if (existing) {
        this.modalEl = existing;
        return;
      }
      const el = document.createElement("div");
      el.id = "importLoadingModal";
      el.className = "modal-overlay import-loading-overlay";
      el.hidden = true;
      el.innerHTML = `
        <div class="import-loading-box" role="dialog" aria-modal="true" aria-labelledby="importModalTitle">
          <div class="import-loading-header">
            <div class="import-spinner-wrap">
              <div class="import-spinner-ring"></div>
            </div>
            <div class="import-header-text">
              <h3 id="importModalTitle" class="import-modal-title">Synchronizing Project Workspace</h3>
              <p id="importModalSubtitle" class="import-modal-subtitle">Processing workspace files...</p>
            </div>
          </div>

          <div class="import-sync-metric-panel">
            <div class="import-metric-header" style="display:flex;align-items:center;">
              <span class="import-metric-label">DATA SYNCHRONIZED</span>
              <span id="importEtaBadge" class="import-eta-badge" style="margin-left:auto;color:var(--accent-text);font-size:0.8rem;font-weight:600;">Calculating ETA...</span>
              <span id="importPercentBadge" class="import-pct-badge" style="margin-left:8px;">0%</span>
            </div>
            <div class="import-metric-values">
              <span id="importBytesSynced" class="import-bytes-main">0 KB</span>
              <span class="import-bytes-divider">/</span>
              <span id="importBytesTotal" class="import-bytes-total">0 KB</span>
              <span id="importFileCounter" class="import-file-counter"></span>
            </div>
          </div>

          <div class="import-progress-track">
            <div id="importProgressBar" class="import-progress-bar" style="width: 0%;">
              <div class="import-progress-shimmer"></div>
            </div>
          </div>

          <div class="import-pipeline-steps">
            <div id="importStep1" class="import-step-item active">
              <span class="step-icon">…</span>
              <span class="step-text">Extracting & validating source files</span>
            </div>
            <div id="importStep2" class="import-step-item">
              <span class="step-icon">○</span>
              <span class="step-text">Indexing C++ motor/sensor devices & LemLib symbols</span>
            </div>
            <div id="importStep3" class="import-step-item">
              <span class="step-icon">○</span>
              <span class="step-text">Committing files to persistent IndexedDB</span>
            </div>
            <div id="importStep4" class="import-step-item">
              <span class="step-icon">○</span>
              <span class="step-text">Finalizing workspace & autonomous routines</span>
            </div>
          </div>

          <div class="import-current-action">
            <span id="importStatusAction" class="import-status-action">Initializing import...</span>
          </div>
        </div>
      `;
      document.body.appendChild(el);
      this.modalEl = el;
    },

    show(opts = {}) {
      const {
        title = "Synchronizing Project Workspace",
        subtitle = "Processing workspace files...",
        totalBytes = 0,
        totalFiles = 0
      } = opts;

      this._ensureDOM();
      const titleEl = document.getElementById("importModalTitle");
      const subtitleEl = document.getElementById("importModalSubtitle");
      const bytesSyncedEl = document.getElementById("importBytesSynced");
      const bytesTotalEl = document.getElementById("importBytesTotal");
      const pctBadge = document.getElementById("importPercentBadge");
      const progressBar = document.getElementById("importProgressBar");
      const statusAction = document.getElementById("importStatusAction");
      const fileCounter = document.getElementById("importFileCounter");

      const formatFn = (global.ProjectManager && global.ProjectManager.formatBytes) ?
        (b) => global.ProjectManager.formatBytes(b) :
        (b) => `${(b / 1024).toFixed(1)} KB`;

      this._startTime = Date.now();
      if (titleEl) titleEl.textContent = title;
      if (subtitleEl) subtitleEl.textContent = subtitle;
      if (bytesSyncedEl) bytesSyncedEl.textContent = "0 B";
      if (bytesTotalEl) bytesTotalEl.textContent = totalBytes > 0 ? formatFn(totalBytes) : "0 B";
      if (pctBadge) pctBadge.textContent = "0%";
      const etaBadge = document.getElementById("importEtaBadge");
      if (etaBadge) etaBadge.textContent = "Calculating ETA...";
      if (progressBar) progressBar.style.width = "0%";
      if (statusAction) statusAction.textContent = "Preparing files for synchronization...";
      if (fileCounter) fileCounter.textContent = totalFiles ? `(${totalFiles} files)` : "";

      this._setStep(1, "active");
      this._setStep(2, "");
      this._setStep(3, "");
      this._setStep(4, "");

      this.modalEl.hidden = false;
      this.modalEl.classList.add("open");
    },

    _setStep(stepNum, state) {
      const el = document.getElementById(`importStep${stepNum}`);
      if (!el) return;
      el.className = `import-step-item ${state}`.trim();
      const icon = el.querySelector(".step-icon");
      if (icon) {
        if (state === "done") icon.textContent = "✓";
        else if (state === "active") icon.textContent = "…";
        else icon.textContent = "○";
      }
    },

    update(opts = {}) {
      const {
        phase = 1,
        pct = 0,
        currentBytes = 0,
        totalBytes = 0,
        message = "",
        currentFile = ""
      } = opts;

      this._ensureDOM();
      const bytesSyncedEl = document.getElementById("importBytesSynced");
      const bytesTotalEl = document.getElementById("importBytesTotal");
      const pctBadge = document.getElementById("importPercentBadge");
      const progressBar = document.getElementById("importProgressBar");
      const statusAction = document.getElementById("importStatusAction");

      const clampedPct = Math.min(100, Math.max(0, Math.round(pct)));
      if (progressBar) progressBar.style.width = `${clampedPct}%`;
      if (pctBadge) pctBadge.textContent = `${clampedPct}%`;

      const etaBadge = document.getElementById("importEtaBadge");
      if (etaBadge && this._startTime && clampedPct > 2 && clampedPct < 100) {
        const elapsedSec = (Date.now() - this._startTime) / 1000;
        const totalEstSec = elapsedSec / (clampedPct / 100);
        const remainingSec = Math.max(1, Math.round(totalEstSec - elapsedSec));
        if (remainingSec < 60) {
          etaBadge.textContent = `~${remainingSec}s remaining`;
        } else {
          etaBadge.textContent = `~${Math.ceil(remainingSec / 60)}m remaining`;
        }
      } else if (etaBadge && clampedPct >= 100) {
        etaBadge.textContent = "Done!";
      }

      const formatFn = (global.ProjectManager && global.ProjectManager.formatBytes) ?
        (b) => global.ProjectManager.formatBytes(b) :
        (b) => `${(b / 1024).toFixed(1)} KB`;

      if (bytesSyncedEl) bytesSyncedEl.textContent = formatFn(currentBytes);
      if (bytesTotalEl && totalBytes > 0) bytesTotalEl.textContent = formatFn(totalBytes);

      if (message && statusAction) {
        statusAction.textContent = currentFile ? `${message} (${currentFile})` : message;
      }

      if (phase === 1) {
        this._setStep(1, "active");
      } else if (phase > 1) {
        this._setStep(1, "done");
      }

      if (phase === 2) {
        this._setStep(2, "active");
      } else if (phase > 2) {
        this._setStep(2, "done");
      }

      if (phase === 3) {
        this._setStep(3, "active");
      } else if (phase > 3) {
        this._setStep(3, "done");
      }

      if (phase === 4) {
        this._setStep(4, "active");
      }
    },

    finish(opts = {}) {
      const {
        bytesSynced = 0,
        totalBytes = 0,
        message = "✓ Synchronization complete!"
      } = opts;

      this._ensureDOM();
      const finalBytes = Math.max(bytesSynced, totalBytes);
      this.update({
        phase: 4,
        pct: 100,
        currentBytes: finalBytes,
        totalBytes: finalBytes,
        message: message
      });
      this._setStep(1, "done");
      this._setStep(2, "done");
      this._setStep(3, "done");
      this._setStep(4, "done");

      const titleEl = document.getElementById("importModalTitle");
      if (titleEl) titleEl.textContent = "Workspace Synchronized!";

      setTimeout(() => {
        this.hide();
      }, 750);
    },

    hide() {
      if (this.modalEl) {
        this.modalEl.classList.remove("open");
        this.modalEl.hidden = true;
      }
    }
  };

  global.ImportProgressModal = ImportProgressModal;

  // Helper for Security Challenge Modal before project wiping
  global.promptWipeChallenge = function(targetName, onConfirmed) {
    const modal = document.getElementById("wipeChallengeModal");
    if (!modal) {
      if (confirm(`Warning: Importing will wipe your current project workspace. Proceed?`)) {
        onConfirmed();
      }
      return;
    }

    const currentNameEl = document.getElementById("wipeCurrentProjectName");
    const targetNameEl = document.getElementById("wipeTargetProjectName");
    const displayEl = document.getElementById("wipeChallengeDisplay");
    const inputEl = document.getElementById("wipeChallengeInput");
    const errorEl = document.getElementById("wipeChallengeError");
    const btnConfirm = document.getElementById("btnWipeConfirmAction");
    const btnRefresh = document.getElementById("btnRefreshWipeChallenge");
    const btnBackup = document.getElementById("btnWipeBackupFirst");
    const btnCancel = document.getElementById("btnWipeChallengeCancel");
    const btnAbort = document.getElementById("btnWipeChallengeAbort");

    if (currentNameEl) {
      const curProjName = (global.ProjectManager && global.ProjectManager.project && global.ProjectManager.project.name) || "Current Project";
      currentNameEl.textContent = curProjName;
    }
    if (targetNameEl) {
      targetNameEl.textContent = targetName || "New Project Bundle";
    }

    let code = "WIPE-" + Math.floor(1000 + Math.random() * 9000);
    if (displayEl) displayEl.textContent = code;

    if (inputEl) {
      inputEl.value = "";
      inputEl.style.borderColor = "var(--border)";
    }
    if (errorEl) errorEl.style.display = "none";
    if (btnConfirm) {
      btnConfirm.disabled = true;
      btnConfirm.style.opacity = "0.5";
      btnConfirm.style.cursor = "not-allowed";
    }

    const closeModal = () => {
      modal.hidden = true;
      modal.classList.remove("open");
    };

    const generateNewCode = () => {
      code = "WIPE-" + Math.floor(1000 + Math.random() * 9000);
      if (displayEl) displayEl.textContent = code;
      if (inputEl) {
        inputEl.value = "";
        inputEl.focus();
      }
      if (btnConfirm) {
        btnConfirm.disabled = true;
        btnConfirm.style.opacity = "0.5";
        btnConfirm.style.cursor = "not-allowed";
      }
      if (errorEl) errorEl.style.display = "none";
    };

    if (btnRefresh) btnRefresh.onclick = generateNewCode;

    if (inputEl) {
      inputEl.oninput = () => {
        const val = inputEl.value.trim().toUpperCase();
        if (val === code) {
          if (btnConfirm) {
            btnConfirm.disabled = false;
            btnConfirm.style.opacity = "1";
            btnConfirm.style.cursor = "pointer";
          }
          if (errorEl) errorEl.style.display = "none";
          inputEl.style.borderColor = "var(--green)";
        } else {
          if (btnConfirm) {
            btnConfirm.disabled = true;
            btnConfirm.style.opacity = "0.5";
            btnConfirm.style.cursor = "not-allowed";
          }
          inputEl.style.borderColor = "var(--border)";
        }
      };
    }

    if (btnBackup) {
      btnBackup.onclick = () => {
        if (global.ProjectManager) {
          global.ProjectManager.exportProjectZip();
        }
      };
    }

    if (btnCancel) btnCancel.onclick = closeModal;
    if (btnAbort) btnAbort.onclick = closeModal;

    if (btnConfirm) {
      btnConfirm.onclick = () => {
        const val = inputEl ? inputEl.value.trim().toUpperCase() : "";
        if (val !== code) {
          if (errorEl) errorEl.style.display = "block";
          return;
        }
        closeModal();
        if (typeof onConfirmed === "function") {
          onConfirmed();
        }
      };
    }

    modal.hidden = false;
    modal.classList.add("open");
    setTimeout(() => {
      if (inputEl) inputEl.focus();
    }, 100);
  };
})(typeof window !== "undefined" ? window : global);
