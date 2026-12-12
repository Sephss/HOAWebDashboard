/* ============================================================
   account.js — Super Admin "Account" module
   - Shows the signed-in Super Admin's own details (live from
     users/{uid}) and lets them edit them.
   - Email, role, UID and status flags are read-only.
   - Lets them change their own password. The current password is
     re-verified with Firebase before the change is made.

   Only the Super Admin role can open this page.
   ============================================================ */
import { guardPage } from "./auth.js";
import { renderShell } from "./sidebar.js";
import {
  auth,
  db,
  ref,
  onValue,
  update,
  DB_PATHS,
  SUPER_ADMIN_ROLE,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
} from "./firebase.js";
import { toast } from "./ui.js";
import { initials, getFullName, escapeHtml, isYes } from "./utils.js";
import { logActivity } from "./activityLogger.js";

// Only these fields can be written from this page.
const EDITABLE = [
  { key: "firstName", label: "First Name", required: true },
  { key: "middleName", label: "Middle Name" },
  { key: "lastName", label: "Last Name", required: true },
  { key: "phoneNumber", label: "Phone Number" },
  { key: "block", label: "Block" },
  { key: "lot", label: "Lot" },
  { key: "street", label: "Street" },
  { key: "lavanyaPhaseType", label: "Lavanya Phase" },
];

const adminProfile = await guardPage();
renderShell("account", adminProfile, { breadcrumb: "Account" });

const isSuperAdmin =
  String(adminProfile?.role || "")
    .trim()
    .toLowerCase() === SUPER_ADMIN_ROLE.toLowerCase();

if (!isSuperAdmin) {
  window.location.replace("index.html");
} else {
  initAccountPage();
}

function initAccountPage() {
  const content = document.getElementById("page-content");
  content.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-header__title">Account</div>
        <div class="page-header__subtitle">Your Super Admin details and sign-in security.</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:24px;align-items:start;">

      <div class="card">
        <div class="card-body" id="accountDetails">
          <div style="padding:30px 0;text-align:center;color:var(--color-grey);font-size:13px;">Loading your details…</div>
        </div>
      </div>

      <div class="card">
        <div class="card-body">
          <div class="section-title" style="font-size:15px;">Change Password</div>
          <p style="font-size:13px;color:var(--color-grey);line-height:1.6;margin:4px 0 16px;">
            Enter your current password, then choose a new one. You'll stay signed in after the change.
          </p>

          <div class="field" id="currentPasswordField">
            <label>Current Password</label>
            <input type="password" class="input" id="currentPasswordInput" autocomplete="current-password">
            <span class="field-error">Enter your current password.</span>
          </div>
          <div class="field" id="newPasswordField">
            <label>New Password</label>
            <input type="password" class="input" id="newPasswordInput" placeholder="At least 6 characters" autocomplete="new-password">
            <span class="field-error">Use at least 6 characters, different from your current password.</span>
          </div>
          <div class="field" id="confirmPasswordField">
            <label>Re-enter New Password</label>
            <input type="password" class="input" id="confirmPasswordInput" autocomplete="new-password">
            <span class="field-error">Passwords do not match.</span>
          </div>

          <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:400;cursor:pointer;margin-bottom:16px;">
            <input type="checkbox" id="showPasswordsToggle"> Show passwords
          </label>

          <button class="btn btn-primary" id="changePasswordBtn">Update Password</button>
        </div>
      </div>

    </div>
  `;

  /* ---------- details (live) ---------- */
  const uid = adminProfile.uid;
  const detailsEl = document.getElementById("accountDetails");
  let record = adminProfile;
  let editing = false;

  renderDetails();

  onValue(
    ref(db, `${DB_PATHS.users}/${uid}`),
    (snap) => {
      record = snap.exists() ? { ...snap.val(), uid } : adminProfile;
      // Don't wipe what the user is typing.
      if (!editing) renderDetails();
    },
    (err) => console.error("Failed to load account details:", err),
  );

  function renderDetails() {
    const r = record;
    const url = String(r.imageUrl || "").trim();
    const hasPhoto = url && url.toLowerCase() !== "none";
    const email = r.email || auth.currentUser?.email || "";
    const dash = (v) => escapeHtml(String(v ?? "").trim() || "—");

    let statusBadge = `<span class="badge badge-approved">Active</span>`;
    if (isYes(r.isArchived))
      statusBadge = `<span class="badge badge-neutral">Archived</span>`;
    else if (isYes(r.isAccountBanned))
      statusBadge = `<span class="badge badge-danger">Banned</span>`;
    else if (isYes(r.isAccountDisabled))
      statusBadge = `<span class="badge badge-neutral">Disabled</span>`;
    else if (!isYes(r.isAccountApprovedByAdmin))
      statusBadge = `<span class="badge badge-pending">Pending</span>`;

    const editableItems = EDITABLE.map((f) => {
      if (!editing) {
        return `<div class="detail-item"><div class="label">${f.label}</div><div class="value">${dash(r[f.key])}</div></div>`;
      }
      return `
        <div class="field" id="field-${f.key}">
          <label for="edit-${f.key}">${f.label}</label>
          <input type="${f.key === "phoneNumber" ? "tel" : "text"}" class="input" id="edit-${f.key}" value="${escapeHtml(String(r[f.key] ?? "").trim())}">
          <span class="field-error">${f.key === "phoneNumber" ? "Enter 7 to 15 digits." : `Enter your ${f.label.toLowerCase()}.`}</span>
        </div>`;
    }).join("");

    const actions = editing
      ? `<button class="btn btn-primary" data-action="save">Save Changes</button>
         <button class="btn" data-action="cancel">Cancel</button>`
      : `<button class="btn btn-primary" data-action="edit">Edit Details</button>`;

    detailsEl.innerHTML = `
      <div class="profile-hero" style="margin-bottom:20px;">
        <div class="avatar">${hasPhoto ? `<img src="${escapeHtml(url)}" alt="">` : initials(getFullName(r) || email)}</div>
        <div>
          <div class="profile-hero__name">${dash(getFullName(r))}</div>
          <div class="profile-hero__email">${dash(email)}</div>
          <div class="profile-hero__badges">
            <span class="badge badge-neutral">${dash(r.role)}</span>
            ${statusBadge}
          </div>
        </div>
      </div>
      <div class="detail-grid">
        ${editableItems}
        <div class="detail-item"><div class="label">Email</div><div class="value" style="word-break:break-all;">${dash(email)}</div></div>
        <div class="detail-item"><div class="label">Role</div><div class="value">${dash(r.role)}</div></div>
        <div class="detail-item"><div class="label">Account UID</div><div class="value mono" style="font-size:11px;word-break:break-all;">${dash(uid)}</div></div>
      </div>
      <div style="display:flex;gap:8px;margin-top:20px;">${actions}</div>
    `;
  }

  detailsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;

    if (btn.dataset.action === "save") {
      saveDetails(btn);
    } else {
      editing = btn.dataset.action === "edit";
      renderDetails();
    }
  });

  async function saveDetails(btn) {
    const changes = {};
    let hasError = false;

    EDITABLE.forEach((f) => {
      const value = document.getElementById(`edit-${f.key}`).value.trim();
      const invalidPhone =
        f.key === "phoneNumber" && value && !/^\+?\d{7,15}$/.test(value);
      const invalid = (f.required && !value) || invalidPhone;

      document
        .getElementById(`field-${f.key}`)
        .classList.toggle("has-error", invalid);
      if (invalid) hasError = true;
      if (value !== String(record[f.key] ?? "").trim()) changes[f.key] = value;
    });

    if (hasError) return;

    const changedKeys = Object.keys(changes);
    if (!changedKeys.length) {
      editing = false;
      renderDetails();
      return;
    }

    if (auth.currentUser?.uid !== uid) {
      toast({ type: "danger", title: "Not allowed" });
      return;
    }

    btn.disabled = true;
    btn.textContent = "Saving…";

    try {
      await update(ref(db, `${DB_PATHS.users}/${uid}`), changes);
    } catch (err) {
      console.error("Failed to save details:", err);
      toast({
        type: "danger",
        title: "Could not save changes",
        desc: err?.message || "Please try again.",
      });
      btn.disabled = false;
      btn.textContent = "Save Changes";
      return;
    }

    record = { ...record, ...changes };
    Object.assign(adminProfile, changes);
    editing = false;
    renderDetails();
    refreshTopbar();
    toast({ type: "success", title: "Changes saved" });

    const labels = EDITABLE.filter((f) => changedKeys.includes(f.key))
      .map((f) => f.label)
      .join(", ");
    try {
      await logActivity(adminProfile, {
        action: "Updated Account",
        module: "Account",
        targetName: getFullName(record),
        details: `Updated: ${labels}`,
      });
    } catch (err) {
      console.error("Activity log failed:", err);
    }
  }

  // Keep the name in the top bar in step without reloading.
  function refreshTopbar() {
    const name = [record.firstName, record.lastName].filter(Boolean).join(" ");
    const nameEl = document.querySelector(".profile-trigger__name");
    const avatarEl = document.querySelector(".profile-trigger .avatar");
    if (nameEl) nameEl.textContent = name || "Admin";
    if (avatarEl) avatarEl.textContent = initials(name || record.email);
  }

  /* ---------- change password ---------- */
  const currentInput = document.getElementById("currentPasswordInput");
  const newInput = document.getElementById("newPasswordInput");
  const confirmInput = document.getElementById("confirmPasswordInput");
  const changeBtn = document.getElementById("changePasswordBtn");

  document
    .getElementById("showPasswordsToggle")
    .addEventListener("change", (e) => {
      const type = e.target.checked ? "text" : "password";
      [currentInput, newInput, confirmInput].forEach((i) => (i.type = type));
    });

  const flag = (id) => document.getElementById(id)?.classList.add("has-error");

  changeBtn.addEventListener("click", async () => {
    [
      "currentPasswordField",
      "newPasswordField",
      "confirmPasswordField",
    ].forEach((id) =>
      document.getElementById(id).classList.remove("has-error"),
    );

    const current = currentInput.value;
    const next = newInput.value;
    const confirm = confirmInput.value;

    let hasError = false;
    if (!current) {
      flag("currentPasswordField");
      hasError = true;
    }
    if (next.length < 6 || next === current) {
      flag("newPasswordField");
      hasError = true;
    }
    if (next !== confirm) {
      flag("confirmPasswordField");
      hasError = true;
    }
    if (hasError) return;

    const user = auth.currentUser;
    if (!user || user.uid !== uid || !user.email) {
      toast({
        type: "danger",
        title: "Not allowed",
        desc: "You can only change the password of the account you're signed in with.",
      });
      return;
    }

    changeBtn.disabled = true;
    changeBtn.textContent = "Updating…";

    try {
      const credential = EmailAuthProvider.credential(user.email, current);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, next);

      toast({
        type: "success",
        title: "Password updated",
        desc: "Use your new password the next time you sign in.",
      });
      currentInput.value = "";
      newInput.value = "";
      confirmInput.value = "";

      // The password itself is never logged.
      await logActivity(adminProfile, {
        action: "Changed Password",
        module: "Account",
        targetName: getFullName(adminProfile) || user.email,
        details: "Changed their own account password",
      });
    } catch (err) {
      if (
        [
          "auth/wrong-password",
          "auth/invalid-credential",
          "auth/invalid-login-credentials",
        ].includes(err?.code)
      ) {
        flag("currentPasswordField");
        toast({ type: "danger", title: "Current password is incorrect" });
      } else {
        toast({
          type: "danger",
          title: "Could not update password",
          desc: friendlyError(err),
        });
      }
    } finally {
      changeBtn.disabled = false;
      changeBtn.textContent = "Update Password";
    }
  });
}

function friendlyError(err) {
  switch (err?.code) {
    case "auth/weak-password":
      return "Password is too weak. Use at least 6 characters.";
    case "auth/requires-recent-login":
      return "For security, please sign out, sign back in, and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a few minutes and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    default:
      return err?.message || "Something went wrong.";
  }
}
