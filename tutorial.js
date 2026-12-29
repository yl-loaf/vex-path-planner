// tutorial.js - The tour of the planner. It never opens by itself: a small notice offers it to people
// who haven't seen it, and the menu can open it at any time.
(function (global) {
  "use strict";

  const STORAGE_KEY_GLOBAL = "lemlib_tutorial_completed_v1";
  const STORAGE_KEY_PREFIX_USER = "lemlib_tutorial_user_";
  const STORAGE_KEY_OFFERED = "lemlib_tutorial_seen_prompt"; // offered at most once per visit

  const TUTORIAL_STEPS = [
    {
      title: "Plan a routine",
      badge: "1 of 8",
      targetSelector: ".suite-header",
      content: `
        <p>In the planner you build a routine from blocks, see it on the field, and export it as C++.</p>
        <p>The field is 144″ square with (0, 0) at the centre. Heading 0° points up and increases clockwise.</p>
      `
    },
    {
      title: "Blocks and start pose",
      badge: "2 of 8",
      targetSelector: ".flowchart-panel",
      content: `
        <ul>
          <li>Drag the robot on the field, or pick a corner preset, to set the start pose.</li>
          <li>Click a command in the palette to add it, or drag it to a position in the sequence.</li>
          <li>Drag a waypoint on the field to change its coordinates.</li>
        </ul>
      `
    },
    {
      title: "Bezier curves",
      badge: "3 of 8",
      targetSelector: "#btnToolBezier",
      content: `
        <ul>
          <li>Press <kbd>B</kbd> or click Bezier, then click the field to add a curve.</li>
          <li>Drag CP1 and CP2 to shape it. Longer handles make a wider curve.</li>
          <li>Hold <kbd>Shift</kbd> while dragging to ignore angle snapping.</li>
        </ul>
      `
    },
    {
      title: "Simulate",
      badge: "4 of 8",
      targetSelector: ".sim-hud-card",
      content: `
        <ul>
          <li>Press <kbd>Space</kbd> or click Simulate to run the routine.</li>
          <li>The clock counts against the 15 s match or 60 s skills limit.</li>
          <li>The Collisions button lists anything the robot hits.</li>
        </ul>
      `
    },
    {
      title: "Match your robot",
      badge: "5 of 8",
      targetSelector: "#tabBtnBot",
      content: `
        <ul>
          <li>Set track width, wheel size, rpm and robot size under Bot &amp; PID. The simulation uses them.</li>
          <li>Copy your lateral and angular gains here so the timing is realistic.</li>
          <li>You can add a top-down photo of your robot. It is scaled to the size you entered.</li>
        </ul>
      `
    },
    {
      title: "Edit the project",
      badge: "6 of 8",
      targetSelector: ".suite-nav",
      content: `
        <ul>
          <li>The planner writes routines to <code>src/autons.cpp</code>. The IDE edits every file in the project.</li>
          <li>Motors, pistons and sensors declared in <code>include/robot-config.h</code> appear in autocomplete.</li>
          <li>Check looks for syntax mistakes. Build with <code>pros make</code> on your computer.</li>
        </ul>
      `
    },
    {
      title: "Connect a V5 Brain",
      badge: "7 of 8",
      targetSelector: "#bannerBrainStatus",
      content: `
        <ul>
          <li>Use Chrome or Edge and plug in by USB, then click Connect.</li>
          <li>You can read battery, ports and program slots.</li>
          <li>To upload, choose the <code>.bin</code> that <code>pros make</code> built.</li>
        </ul>
      `
    },
    {
      title: "Bring in existing code",
      badge: "8 of 8",
      targetSelector: ".suite-nav",
      content: `
        <p>Paste a routine into the <a href="translator.html" target="_blank">Translator</a> to turn it into blocks. Commands it doesn't recognise are kept as custom code.</p>
        <p>You can reopen this tour from the menu.</p>
      `
    }
  ];

  class LemLibTutorial {
    constructor() {
      this.currentStep = 0;
      this.active = false;
      this.modalEl = null;
      this.spotlightEl = null;
      this.offerEl = null;
      this.init();
    }

    init() {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => this.offerTour());
      } else {
        this.offerTour();
      }
    }

    // Shows "New here?" in the corner of the planner to anyone who hasn't taken or closed it yet
    offerTour() {
      if (!document.getElementById("homepageView") || window.location.hash === "#home") return;
      try {
        const account = JSON.parse(localStorage.getItem("lemlib_saved_google_user") || "null");
        const seen = localStorage.getItem(STORAGE_KEY_GLOBAL) === "true" ||
          Boolean(account && account.uid && localStorage.getItem(STORAGE_KEY_PREFIX_USER + account.uid) === "true");
        if (seen || sessionStorage.getItem(STORAGE_KEY_OFFERED) === "true") return;
        sessionStorage.setItem(STORAGE_KEY_OFFERED, "true");
        localStorage.setItem("lemlib_first_visit_done", "true");
      } catch (e) {
        console.warn("Couldn't check whether the tour was seen:", e);
        return;
      }
      setTimeout(() => { if (!this.active) this.showOffer(); }, 800);
    }

    showOffer() {
      if (this.offerEl) return;
      const box = document.createElement("div");
      box.id = "tourOffer";
      box.className = "page-notice";
      box.setAttribute("role", "status");
      box.innerHTML = `
        <span>New here?</span>
        <button type="button" class="linkish" id="btnTourOfferStart">Take the tour</button>
        <button type="button" class="modal-close" id="btnTourOfferClose" aria-label="Close">×</button>
      `;
      document.body.appendChild(box);
      this.offerEl = box;
      box.querySelector("#btnTourOfferStart").onclick = () => this.start(0);
      box.querySelector("#btnTourOfferClose").onclick = () => this.markCompleted();
    }

    start(step = 0) {
      this.currentStep = Math.max(0, Math.min(step, TUTORIAL_STEPS.length - 1));
      this.active = true;
      this.markCompleted();
      this.render();
      this.highlightTarget();
    }

    render() {
      this.ensureDOM();
      const stepData = TUTORIAL_STEPS[this.currentStep];
      const totalSteps = TUTORIAL_STEPS.length;
      const isFirst = this.currentStep === 0;
      const isLast = this.currentStep === totalSteps - 1;

      // Render step indicators
      let dotsHtml = "";
      for (let i = 0; i < totalSteps; i++) {
        dotsHtml += `<span class="tut-dot ${i === this.currentStep ? "active" : ""}" data-step="${i}" title="Jump to Step ${i + 1}"></span>`;
      }

      this.modalEl.innerHTML = `
        <div class="tut-dialog-card">
          <div class="tut-header">
            <div class="tut-header-badge">
              <span class="tut-badge-text">${stepData.badge}</span>
            </div>
            <button type="button" class="tut-close-btn" id="btnTutClose" title="Close tutorial">&times;</button>
          </div>

          <h3 class="tut-title">${stepData.title}</h3>

          <div class="tut-body">
            ${stepData.content}
          </div>

          <div class="tut-footer">
            <div class="tut-progress-wrap">
              <div class="tut-dots">${dotsHtml}</div>
            </div>

            <div class="tut-buttons">
              ${!isFirst ? `<button type="button" id="btnTutPrev" class="btn-tut-secondary">Back</button>` : `<button type="button" id="btnTutSkip" class="btn-tut-secondary">Skip</button>`}
              ${!isLast ? `<button type="button" id="btnTutNext" class="btn-tut-primary">Next</button>` : `<button type="button" id="btnTutFinish" class="btn-tut-primary" style="background:var(--green);border-color:var(--green);">Done</button>`}
            </div>
          </div>
        </div>
      `;

      // Wire events
      const btnClose = this.modalEl.querySelector("#btnTutClose");
      if (btnClose) btnClose.onclick = () => this.close();

      const btnSkip = this.modalEl.querySelector("#btnTutSkip");
      if (btnSkip) btnSkip.onclick = () => this.close();

      const btnPrev = this.modalEl.querySelector("#btnTutPrev");
      if (btnPrev) btnPrev.onclick = () => this.prev();

      const btnNext = this.modalEl.querySelector("#btnTutNext");
      if (btnNext) btnNext.onclick = () => this.next();

      const btnFinish = this.modalEl.querySelector("#btnTutFinish");
      if (btnFinish) btnFinish.onclick = () => this.finish();

      // Dot clicking
      const dots = this.modalEl.querySelectorAll(".tut-dot");
      dots.forEach(dot => {
        dot.onclick = () => {
          const s = parseInt(dot.getAttribute("data-step"), 10);
          this.start(s);
        };
      });

      // Show modal
      this.modalEl.style.display = "flex";
    }

    highlightTarget() {
      const stepData = TUTORIAL_STEPS[this.currentStep];
      if (!this.spotlightEl) {
        this.spotlightEl = document.createElement("div");
        this.spotlightEl.className = "tut-spotlight-box";
        document.body.appendChild(this.spotlightEl);
      }

      if (stepData.targetSelector) {
        const target = document.querySelector(stepData.targetSelector);
        if (target && target.offsetParent !== null) {
          const rect = target.getBoundingClientRect();
          this.spotlightEl.style.display = "block";
          this.spotlightEl.style.top = `${rect.top - 6}px`;
          this.spotlightEl.style.left = `${rect.left - 6}px`;
          this.spotlightEl.style.width = `${rect.width + 12}px`;
          this.spotlightEl.style.height = `${rect.height + 12}px`;
          return;
        }
      }
      this.spotlightEl.style.display = "none";
    }

    ensureDOM() {
      if (!this.modalEl) {
        this.modalEl = document.createElement("div");
        this.modalEl.id = "tutBackdropModal";
        this.modalEl.className = "tut-backdrop-modal";
        document.body.appendChild(this.modalEl);

        // Close on backdrop click outside dialog
        this.modalEl.addEventListener("click", (e) => {
          if (e.target === this.modalEl) {
            this.close();
          }
        });

        // Keydown navigation
        window.addEventListener("keydown", (e) => {
          if (!this.active) return;
          if (e.key === "Escape") this.close();
          if (e.key === "ArrowRight") this.next();
          if (e.key === "ArrowLeft") this.prev();
        });
      }
    }

    next() {
      if (this.currentStep < TUTORIAL_STEPS.length - 1) {
        this.start(this.currentStep + 1);
      } else {
        this.finish();
      }
    }

    prev() {
      if (this.currentStep > 0) {
        this.start(this.currentStep - 1);
      }
    }

    finish() {
      this.close();
      if (typeof window.showToast === "function") window.showToast("You can open the tour again from the menu.");
    }

    // The offer doesn't come back once someone has taken the tour or closed the offer
    markCompleted() {
      if (this.offerEl) {
        this.offerEl.remove();
        this.offerEl = null;
      }
      try {
        if (localStorage.getItem(STORAGE_KEY_GLOBAL) === "true") return;
        localStorage.setItem(STORAGE_KEY_GLOBAL, "true");
        // Also mark for active Google user if present
        const userJson = localStorage.getItem("lemlib_saved_google_user");
        if (userJson) {
          const parsed = JSON.parse(userJson);
          if (parsed && parsed.uid) {
            localStorage.setItem(STORAGE_KEY_PREFIX_USER + parsed.uid, "true");
            // If firebase is available, sync to Firestore
            if (typeof firebase !== "undefined" && firebase.firestore && firebase.auth) {
              const u = firebase.auth().currentUser;
              if (u) {
                firebase.firestore().collection("users").doc(u.uid).collection("settings").doc("tutorial").set({
                  completed: true,
                  completedAt: Date.now()
                }, { merge: true }).catch(() => {});
              }
            }
          }
        }
      } catch (e) {
        console.warn("Save tutorial completion:", e);
      }
    }

    close() {
      this.active = false;
      if (this.modalEl) this.modalEl.style.display = "none";
      if (this.spotlightEl) this.spotlightEl.style.display = "none";
    }
  }

  // Singleton instance
  global.LemLibTutorial = new LemLibTutorial();
  global.openTutorial = function (stepIndex = 0) {
    if (global.LemLibTutorial) {
      global.LemLibTutorial.start(stepIndex);
    }
  };

  // The guide to the comments the simulator reads, opened from the field, the Scoring panel and C++ blocks
  const SCORING_COMMENTS = [
    ["// pin collected", "Picks up the nearest pin on the field or from a loader. The robot can hold one pin at a time."],
    ["// pin deposited", "Places the pin on the nearest goal. With nothing collected, that's the robot's preload. A pin in your color is worth 5 points."],
    ["// turn toggle CW", "Sets the nearest toggle to red. A toggle scores nothing itself, but it decides who owns the yellow pins in its quadrant. Those are worth 10 points each."],
    ["// turn toggle CCW", "Sets the nearest toggle to blue."],
  ];

  global.openOverrideCommentTutorial = function () {
    let dialog = document.getElementById("overrideCommentGuideModal");
    if (!dialog) {
      dialog = document.createElement("div");
      dialog.id = "overrideCommentGuideModal";
      dialog.className = "modal scoring-modal";
      dialog.innerHTML = `
        <div class="modal-card scoring-modal-card" role="dialog" aria-labelledby="commentGuideTitle">
          <div class="scoring-modal-header">
            <h2 id="commentGuideTitle">Scoring comments</h2>
            <button type="button" class="modal-close-btn" title="Close" aria-label="Close" data-close>&times;</button>
          </div>
          <div class="scoring-modal-body">
            <p class="scoring-modal-desc">Add one of these to a block's comment, or to the code in a C++ block. The simulator acts on it when the robot reaches that block.</p>
            <dl class="comment-guide">
              ${SCORING_COMMENTS.map(([comment, meaning]) => `
              <div>
                <dt><code>${comment}</code><button type="button" class="toolbar-btn" data-copy="${comment}">Copy</button></dt>
                <dd>${meaning}</dd>
              </div>`).join("")}
            </dl>
            <p class="scoring-modal-desc">Points are from game manual 2.0. Cups aren't counted.</p>
          </div>
          <div class="scoring-modal-footer">
            <button type="button" class="primary" data-close>Done</button>
          </div>
        </div>`;
      dialog.addEventListener("click", async (e) => {
        if (e.target === dialog || e.target.closest("[data-close]")) {
          dialog.hidden = true;
          dialog.classList.remove("open");
          return;
        }
        const copy = e.target.closest("[data-copy]");
        if (!copy) return;
        try {
          await navigator.clipboard.writeText(copy.dataset.copy);
          copy.textContent = "Copied";
        } catch (_) {
          copy.textContent = "Couldn't copy";
        }
        setTimeout(() => { copy.textContent = "Copy"; }, 1500);
      });
      document.body.appendChild(dialog);
    }
    dialog.hidden = false;
    dialog.classList.add("open");
  };

})(typeof window !== "undefined" ? window : this);

