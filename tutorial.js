/**
 * VEX V5 LemLib Suite - Interactive Onboarding Tutorial
 * Handles new user onboarding for fresh browser visits, new IP addresses,
 * and newly authenticated Google accounts, with spotlighting and visual walkthroughs.
 */
(function (global) {
  "use strict";

  const STORAGE_KEY_GLOBAL = "lemlib_tutorial_completed_v1";
  const STORAGE_KEY_PREFIX_USER = "lemlib_tutorial_user_";
  const STORAGE_KEY_SEEN_MODAL = "lemlib_tutorial_seen_prompt";

  const TUTORIAL_STEPS = [
    {
      title: "Plan a routine",
      badge: "1 of 8",
      targetSelector: ".suite-header",
      content: `
        <p>This is the path planner. You build a routine from blocks on the left, see it on the field, and export it as C++.</p>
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
      this.init();
    }

    init() {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => this.checkAutoLaunch());
      } else {
        setTimeout(() => this.checkAutoLaunch(), 600);
      }
    }

    /**
     * Determine if the current visitor should be prompted with the tutorial:
     * - Brand new visitor / new IP address (localStorage not set)
     * - Newly signed in Google account that hasn't completed it
     */
    checkAutoLaunch() {
      try {
        const hasCompletedGlobal = localStorage.getItem(STORAGE_KEY_GLOBAL) === "true";
        const hasSeenPrompt = sessionStorage.getItem(STORAGE_KEY_SEEN_MODAL) === "true";

        // Check if user is logged into Google
        const userJson = localStorage.getItem("lemlib_saved_google_user");
        let userUid = null;
        if (userJson) {
          try {
            const parsed = JSON.parse(userJson);
            if (parsed && parsed.uid) userUid = parsed.uid;
          } catch (_) {}
        }

        const userCompleted = userUid ? localStorage.getItem(STORAGE_KEY_PREFIX_USER + userUid) === "true" : false;

        // If neither global nor user has completed, directly launch the full tutorial on first visit:
        if (!hasCompletedGlobal && !userCompleted && !hasSeenPrompt) {
          sessionStorage.setItem(STORAGE_KEY_SEEN_MODAL, "true");
          localStorage.setItem("lemlib_first_visit_done", "true");
          setTimeout(() => {
            if (!this.active) {
              this.start(0);
            }
          }, 800);
        }
      } catch (e) {
        console.warn("Tutorial auto-launch check:", e);
      }
    }

    showWelcomeToast() {
      if (this.active) return;
      let toast = document.getElementById("tutWelcomeBanner");
      if (!toast) {
        toast = document.createElement("div");
        toast.id = "tutWelcomeBanner";
        toast.className = "tut-welcome-banner";
        toast.innerHTML = `
          <div class="tut-welcome-content">
            <div class="tut-welcome-text">
              <strong>New here?</strong>
              <span>The tour covers blocks, simulation and export.</span>
            </div>
          </div>
          <div class="tut-welcome-actions">
            <button type="button" id="btnStartWelcomeTour" class="btn-tut-primary">Start tour</button>
            <button type="button" id="btnDismissWelcomeTour" class="btn-tut-dismiss">Later</button>
          </div>
        `;
        document.body.appendChild(toast);

        document.getElementById("btnStartWelcomeTour").onclick = () => {
          toast.remove();
          this.start(0);
        };
        document.getElementById("btnDismissWelcomeTour").onclick = () => {
          toast.remove();
        };
      }
    }

    start(step = 0) {
      this.currentStep = Math.max(0, Math.min(step, TUTORIAL_STEPS.length - 1));
      this.active = true;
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
              <label class="tut-dont-show">
                <input type="checkbox" id="chkDontShowAgain" />
                <span>Don't show again</span>
              </label>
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
      this.markCompleted();
      this.close();
      if (typeof window.showToast === "function") {
        window.showToast("Tutorial completed! You can re-open it anytime from Help or Tools menu.");
      }
    }

    markCompleted() {
      try {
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
      const chk = this.modalEl?.querySelector("#chkDontShowAgain");
      if (chk && chk.checked) {
        this.markCompleted();
      }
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

  /**
   * Dedicated Interactive Tutorial Dialog for VRC Override Dynamic Comment Triggers
   */
  global.openOverrideCommentTutorial = function () {
    let guideModal = document.getElementById("overrideCommentGuideModal");
    if (!guideModal) {
      guideModal = document.createElement("div");
      guideModal.id = "overrideCommentGuideModal";
      guideModal.className = "modal tutorial-guide-modal";
      guideModal.innerHTML = `
        <div class="modal-card" style="max-width:680px;background:var(--panel);border:1px solid var(--amber-line);border-radius:var(--radius);box-shadow:var(--shadow-pop);color:var(--text-heading);padding:0;overflow:hidden;">
          <div style="background:var(--amber-soft);padding:16px 20px;border-bottom:1px solid var(--amber-line);display:flex;align-items:center;justify-content:space-between;">
            <div style="display:flex;align-items:center;gap:10px;">
              <div>
                <h3 style="margin:0;font-size:1.15rem;color:var(--amber-text);font-weight:700;">VRC Override Autonomous Comment Guide</h3>
                <span style="font-size:0.75rem;color:var(--text);">How to use action comments to trigger pin collection, goal deposition, and wall toggles</span>
              </div>
            </div>
            <button type="button" class="modal-close-btn" id="btnCloseCommentGuide" style="background:transparent;border:none;color:var(--muted);font-size:1.2rem;cursor:pointer;">&times;</button>
          </div>

          <div style="padding:20px;max-height:65vh;overflow-y:auto;display:flex;flex-direction:column;gap:16px;font-size:0.85rem;line-height:1.5;">

            <div style="background:var(--panel);border-radius:var(--radius);padding:12px 16px;border-left:4px solid var(--accent);">
              <strong style="color:var(--accent-text);font-size:0.9rem;">What are Comment Triggers?</strong>
              <p style="margin:4px 0 0;color:var(--text);">In the path planner, you can write natural C++ comments (in any action's <strong>Comment</strong>, <strong>Label</strong>, or <strong>Custom Code</strong> field). During simulation playback, the engine reads these comments and automatically updates the robot and field!</p>
            </div>

            <div style="display:grid;grid-template-columns:1fr;gap:12px;">

              <!-- Trigger 1 -->
              <div style="background:var(--card);border-radius:var(--radius);padding:12px;border:1px solid var(--border);">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                  <span style="font-weight:700;color:var(--red-text);font-size:0.88rem;">1. Collecting a Pin</span>
                  <code style="background:var(--panel);color:var(--amber-text);padding:2px 8px;border-radius:var(--radius);border:1px solid var(--amber-line);font-family:var(--font-mono);">// pin collected</code>
                </div>
                <p style="margin:0 0 8px;color:var(--muted);font-size:0.8rem;">
                  When the robot reaches this waypoint, it grabs the nearest pin from the foam tile or from a match loader chute. The pin attaches to the robot and moves with it.
                </p>
                <div style="display:flex;align-items:center;justify-content:space-between;background:var(--panel);padding:6px 10px;border-radius:var(--radius);">
                  <span style="color:var(--muted);font-size:0.75rem;">Rule: Robot carries max 1 pin at a time. Match loaders always keep a pin ready.</span>
                  <button type="button" class="btn-xs-clean" onclick="navigator.clipboard.writeText('// pin collected'); if(window.showToast) window.showToast('✓ Copied // pin collected');" style="color:var(--accent-text);cursor:pointer;">Copy</button>
                </div>
              </div>

              <!-- Trigger 2 -->
              <div style="background:var(--card);border-radius:var(--radius);padding:12px;border:1px solid var(--border);">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                  <span style="font-weight:700;color:var(--accent-text);font-size:0.88rem;">2. Depositing &amp; Stacking on a Goal</span>
                  <code style="background:var(--panel);color:var(--amber-text);padding:2px 8px;border-radius:var(--radius);border:1px solid var(--amber-line);font-family:var(--font-mono);">// pin deposited</code>
                </div>
                <p style="margin:0 0 8px;color:var(--muted);font-size:0.8rem;">
                  When the robot reaches this waypoint, it drops the carried pin into the nearest goal. The goal stacks the pin and displays the live stack count (e.g. <code>2 1</code>).
                </p>
                <div style="display:flex;align-items:center;justify-content:space-between;background:var(--panel);padding:6px 10px;border-radius:var(--radius);">
                  <span style="color:var(--muted);font-size:0.75rem;">Scoring: +5 pts for alliance pin · +10 pts for yellow pin if toggle owned.</span>
                  <button type="button" class="btn-xs-clean" onclick="navigator.clipboard.writeText('// pin deposited'); if(window.showToast) window.showToast('✓ Copied // pin deposited');" style="color:var(--accent-text);cursor:pointer;">Copy</button>
                </div>
              </div>

              <!-- Trigger 3 -->
              <div style="background:var(--card);border-radius:var(--radius);padding:12px;border:1px solid var(--border);">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                  <span style="font-weight:700;color:var(--green-text);font-size:0.88rem;">3. Turning Wall Toggles</span>
                  <div style="display:flex;gap:6px;">
                    <code style="background:var(--panel);color:var(--red-text);padding:2px 6px;border-radius:var(--radius);font-family:var(--font-mono);">// turn toggle CW</code>
                    <code style="background:var(--panel);color:var(--accent-text);padding:2px 6px;border-radius:var(--radius);font-family:var(--font-mono);">// turn toggle CCW</code>
                  </div>
                </div>
                <p style="margin:0 0 8px;color:var(--muted);font-size:0.8rem;">
                  When near any of the 4 perimeter wall toggles (West, East, North, South), this comment rotates the toggle: <strong>CW</strong> sets it to Red Alliance, and <strong>CCW</strong> sets it to Blue Alliance.
                </p>
                <div style="display:flex;align-items:center;justify-content:space-between;background:var(--panel);padding:6px 10px;border-radius:var(--radius);">
                  <span style="color:var(--muted);font-size:0.75rem;">Scoring: +10 pts per controlled toggle · Doubles quadrant yellow pin score!</span>
                  <button type="button" class="btn-xs-clean" onclick="navigator.clipboard.writeText('// turn toggle CW'); if(window.showToast) window.showToast('✓ Copied // turn toggle CW');" style="color:var(--accent-text);cursor:pointer;">Copy CW</button>
                </div>
              </div>

            </div>

            <div style="background:var(--amber-soft);border:1px solid var(--amber-line);border-radius:var(--radius);padding:10px 14px;">
              <strong style="color:var(--amber-text);">Quick 1-Click Insert:</strong>
              <p style="margin:2px 0 0;color:var(--text);font-size:0.78rem;">You don't need to type these out manually! Inside any action block in the sidebar, click the quick snippet chips like <strong>[// pin collected]</strong> to insert them instantly into your routine.</p>
            </div>

          </div>

          <div style="background:var(--card);padding:12px 20px;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:0.75rem;color:var(--muted);">VRC Override 2026-27 Autonomous Rules</span>
            <button type="button" class="primary" id="btnDoneCommentGuide" style="background:var(--amber);color:#fff;font-weight:700;border:none;padding:6px 16px;border-radius:var(--radius);cursor:pointer;">Got it!</button>
          </div>
        </div>
      `;
      document.body.appendChild(guideModal);

      const closeBtn = guideModal.querySelector("#btnCloseCommentGuide");
      const doneBtn = guideModal.querySelector("#btnDoneCommentGuide");
      const closeFn = () => {
        guideModal.style.display = "none";
        guideModal.classList.remove("open");
      };
      if (closeBtn) closeBtn.onclick = closeFn;
      if (doneBtn) doneBtn.onclick = closeFn;
      guideModal.onclick = (e) => { if (e.target === guideModal) closeFn(); };
    }

    guideModal.style.display = "flex";
    guideModal.classList.add("open");
  };

})(typeof window !== "undefined" ? window : this);

