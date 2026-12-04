// --- 1. CONFIGURATION FIREBASE & EMAILJS ---
const firebaseConfig = {
  apiKey: "AIzaSyDTqkCzvp29fbN5hNNcEAeNfp-Qoo_uakc",
  authDomain: "campus-academie.firebaseapp.com",
  databaseURL: "https://campus-academie-default-rtdb.firebaseio.com",
  projectId: "campus-academie",
  storageBucket: "campus-academie.firebasestorage.app",
  messagingSenderId: "855789971018",
  appId: "1:855789971018:web:08168543fd93a0884128b3",
};

const EMAILJS_CONFIG = {
  publicKey: "4jKMoBwwfy42AdvhB",
  serviceId: "service_yotuy1c",
  templateLoginId: "template_7vgzhme",
};

firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const auth = firebase.auth();

if (window.emailjs && EMAILJS_CONFIG.publicKey) {
  emailjs.init(EMAILJS_CONFIG.publicKey);
}

// --- 2. DONNÉES PAR DÉFAUT ---
const DEFAULT_KEYS = {
  "CAMPUS-2026-DEMO": {
    name: "Étudiant Test (Démo)",
    active: true,
    isAdmin: false,
  },
  "WEB-2026-X9Y2": { name: "Kossi Mensah", active: true, isAdmin: false },
};

const DEFAULT_COURSES = {
  1: {
    id: "1",
    title: "Maîtrise complète de HTML5 & CSS3 Moderne",
    category: "Développement Web",
    video: "https://www.youtube.com/embed/Lbn2THgn_Sw",
    pdf: "https://pdfbib.com/apprenez-a-coder-en-html5-et-en-css3",
    desc: "Apprenez les bases solides du balisage sémantique, Flexbox, Grid et le design responsive pour mobile.",
  },
  2: {
    id: "2",
    title: "Introduction au Langage C & Algorithmique",
    category: "Programmation C",
    video: "https://www.youtube.com/embed/_6o8buFqPaY",
    pdf: "https://hal.science/cel-01176119v2",
    desc: "Maîtrisez les pointeurs, la gestion de la mémoire, les boucles et les structures conditionnelles dans le terminal.",
  },
};

// Variables d'état
let cachedCourses = [];
let cachedKeys = {};
let completedCoursesMap = {};
let studentNotesMap = {};
let activeCourseId = null;
let commentsListenerRef = null;
let studentKeyRef = null;

// --- SYSTÈME DE NOTIFICATIONS TOAST DYNAMIQUES ---
function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) return;

  const styles = {
    success: "bg-slate-900 border-emerald-500/50 text-emerald-300",
    error: "bg-slate-900 border-red-500/50 text-red-300",
    info: "bg-slate-900 border-amber-500/50 text-amber-300",
  };
  const icons = {
    success: "fa-circle-check text-emerald-400",
    error: "fa-circle-exclamation text-red-400",
    info: "fa-bell text-amber-400",
  };

  const toast = document.createElement("div");
  toast.className = `pointer-events-auto border rounded-xl px-4 py-3 shadow-2xl flex items-center gap-3 text-xs font-semibold toast-enter ${styles[type] || styles.info}`;
  toast.innerHTML = `
    <i class="fa-solid ${icons[type] || icons.info} text-base"></i>
    <span class="flex-1">${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transition = "opacity 0.3s ease";
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// --- 3. INITIALISATION & SYNCHRONISATION TEMPS RÉEL ---
document.addEventListener("DOMContentLoaded", () => {
  db.ref("coursesData").on("value", (snapshot) => {
    const data = snapshot.val();
    cachedCourses = data ? Object.values(data) : [];
    loadCourses();
    updateProgressBar();
    renderAdminCoursesList();
  });

  checkAuthSession();

  auth.onAuthStateChanged(async (adminUser) => {
    if (adminUser) {
      await initDatabaseIfEmpty();
      db.ref("campus_keys").on("value", (snapshot) => {
        cachedKeys = snapshot.val() || {};
        renderAdminKeysList();
      });
    }
  });
});

async function initDatabaseIfEmpty() {
  const coursesSnap = await db.ref("coursesData").get();
  if (!coursesSnap.exists()) {
    await db.ref("coursesData").set(DEFAULT_COURSES);
  }

  const keysSnap = await db.ref("campus_keys").get();
  if (!keysSnap.exists()) {
    await db.ref("campus_keys").set(DEFAULT_KEYS);
  }
}

function listenToStudentKey(code) {
  const cleanCode = String(code || "")
    .trim()
    .toUpperCase();
  if (!cleanCode) return;

  if (studentKeyRef) {
    studentKeyRef.off();
    studentKeyRef = null;
  }

  studentKeyRef = db.ref(`campus_keys/${cleanCode}`);
  studentKeyRef.on("value", (snapshot) => {
    const keyInfo = snapshot.val();
    if (!keyInfo) return;

    if (!keyInfo.active) {
      showToast("Votre accès a été suspendu par l'administrateur.", "error");
      logout();
      return;
    }

    const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
    if (
      currentUser &&
      !currentUser.isAdmin &&
      keyInfo.boundDeviceId &&
      keyInfo.boundDeviceId !== currentUser.deviceId
    ) {
      showToast("Session fermée : clé associée à un autre appareil.", "error");
      logout();
      return;
    }

    completedCoursesMap = keyInfo.completedCourses || {};
    studentNotesMap = keyInfo.notes || {};
    loadCourses();
    updateProgressBar();
    if (activeCourseId) updateCompleteButtonUI(activeCourseId);
  });
}

// --- 4. AUTHENTIFICATION & ALERTE EMAIL ---
function toggleAdminLoginForm() {
  const form = document.getElementById("adminLoginForm");
  const err = document.getElementById("adminAuthError");
  if (err) err.classList.add("hidden");
  if (form) form.classList.toggle("hidden");
}
function getOrCreateDeviceId() {
  let deviceId = localStorage.getItem("campus_device_id");
  if (!deviceId) {
    deviceId =
      "dev_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).substring(2, 10);
    localStorage.setItem("campus_device_id", deviceId);
  }
  return deviceId;
}

function generateSessionToken() {
  return (
    "sess_" +
    Date.now().toString(36) +
    "_" +
    Math.random().toString(36).substring(2, 10)
  );
}
async function handleAccessAuth(event) {
  event.preventDefault();
  const input = document.getElementById("accessCodeInput");
  const errorEl = document.getElementById("authErrorMessage");
  const submitBtn = document.getElementById("unlockSubmitBtn");
  const code = (input ? input.value : "").trim().toUpperCase();

  if (errorEl) errorEl.classList.add("hidden");
  if (!code) return;

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>Vérification en cours...</span>`;
  }

  try {
    let keyInfo = null;
    const snap = await db.ref(`campus_keys/${code}`).get();

    if (snap.exists()) {
      keyInfo = snap.val();
    } else if (DEFAULT_KEYS[code]) {
      keyInfo = DEFAULT_KEYS[code];
    }

    if (!keyInfo || !keyInfo.active) {
      if (errorEl) {
        errorEl.querySelector("span").textContent = !keyInfo
          ? "Code d'accès invalide !"
          : "Votre accès est suspendu ou expiré !";
        errorEl.classList.remove("hidden");
      }
      showToast("Clé d'accès refusée.", "error");
      return;
    }
    // Vérification anti-double utilisation (1 clé = 1 appareil)
    const deviceId = getOrCreateDeviceId();
    if (
      !keyInfo.isAdmin &&
      keyInfo.boundDeviceId &&
      keyInfo.boundDeviceId !== deviceId
    ) {
      if (errorEl) {
        errorEl.querySelector("span").textContent =
          "Cette clé est déjà liée à un autre appareil ! Contactez l'administrateur.";
        errorEl.classList.remove("hidden");
      }
      showToast("Clé déjà utilisée sur un autre appareil.", "error");
      return;
    }

    const sessionToken = generateSessionToken();

    // Enregistrer l'appareil et la session active dans Firebase
    if (!keyInfo.isAdmin) {
      await db.ref(`campus_keys/${code}`).update({
        boundDeviceId: deviceId,
        activeSessionToken: sessionToken,
        lastLoginAt: new Date().toISOString(),
      });
    }

    const sessionUser = {
      code,
      name: keyInfo.name || "Étudiant",
      isAdmin: Boolean(keyInfo.isAdmin),
      deviceId,
      sessionToken,
    };

    localStorage.setItem("campus_current_user", JSON.stringify(sessionUser));
    completedCoursesMap = keyInfo.completedCourses || {};
    studentNotesMap = keyInfo.notes || {};

    sendLoginNotificationEmail(sessionUser.name, sessionUser.code);
    showToast(`Bienvenue ${sessionUser.name} !`, "success");
    checkAuthSession();
  } catch (err) {
    console.error("Erreur lors de la vérification du code :", err);
    showToast("Erreur réseau lors de la connexion.", "error");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i class="fa-solid fa-unlock"></i><span>Déverrouiller mes Cours</span>`;
    }
  }
}

const ADMIN_NICKNAME = "Pito...DevMaster";
async function handleAdminEmailAuth(event) {
  event.preventDefault();
  const email = document.getElementById("adminEmailInput").value.trim();
  const password = document.getElementById("adminPasswordInput").value;
  const errorEl = document.getElementById("adminAuthError");

  if (errorEl) errorEl.classList.add("hidden");

  try {
    await auth.signInWithEmailAndPassword(email, password);

    const sessionUser = {
      code: "ADMIN",
      name: ADMIN_NICKNAME,
      isAdmin: true,
    };

    localStorage.setItem("campus_current_user", JSON.stringify(sessionUser));
    document.getElementById("adminLoginForm").reset();
    showToast(`Bienvenue ${ADMIN_NICKNAME} !`, "success");
    checkAuthSession();
  } catch (err) {
    console.error("Erreur connexion admin :", err);
    if (errorEl) {
      errorEl.textContent = "Identifiants administrateur incorrects.";
      errorEl.classList.remove("hidden");
    }
    showToast("Échec de la connexion admin.", "error");
  }
}

function sendLoginNotificationEmail(studentName, studentCode, retryCount = 0) {
  if (
    !window.emailjs ||
    typeof EMAILJS_CONFIG === "undefined" ||
    !EMAILJS_CONFIG.serviceId ||
    !EMAILJS_CONFIG.templateLoginId
  ) {
    return;
  }

  const now = new Date().toLocaleString("fr-FR", {
    dateStyle: "full",
    timeStyle: "medium",
  });

  const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const platform = navigator.platform || "Appareil";
  const deviceInfo = `${isMobile ? "Mobile" : "Ordinateur"} (${platform})`;

  emailjs
    .send(EMAILJS_CONFIG.serviceId, EMAILJS_CONFIG.templateLoginId, {
      student_name: studentName,
      student_code: studentCode,
      login_time: now,
      device_info: deviceInfo,
      message: `Connexion de ${studentName} (${studentCode}) le ${now} depuis ${deviceInfo}`,
    })
    .catch(() => {
      if (retryCount < 1) {
        setTimeout(() => {
          sendLoginNotificationEmail(studentName, studentCode, retryCount + 1);
        }, 1500);
      }
    });
}

function checkAuthSession() {
  const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
  const authSection = document.getElementById("authSection");
  const dashboardSection = document.getElementById("dashboardSection");
  const userInfoBadge = document.getElementById("userInfoBadge");
  const userNameDisplay = document.getElementById("userNameDisplay");
  const adminNavBtn = document.getElementById("adminNavBtn");
  const welcomeFirstName = document.getElementById("welcomeStudentFirstName");

  if (currentUser) {
    authSection.classList.add("hidden");
    dashboardSection.classList.remove("hidden");
    userInfoBadge.classList.remove("hidden");
    userInfoBadge.classList.add("flex");
    userNameDisplay.textContent = currentUser.name;

    if (welcomeFirstName) {
      welcomeFirstName.textContent = currentUser.name.split(" ")[0];
    }

    document.getElementById("licenseOwner").textContent = currentUser.name;
    document.getElementById("licenseID").textContent =
      `Licence: ${currentUser.code}`;

    if (currentUser.isAdmin && adminNavBtn) {
      adminNavBtn.classList.remove("hidden");
      adminNavBtn.classList.add("flex");
    } else {
      if (adminNavBtn) {
        adminNavBtn.classList.add("hidden");
        adminNavBtn.classList.remove("flex");
      }
      if (currentUser.code) {
        listenToStudentKey(currentUser.code);
      }
    }

    loadCourses();
    updateProgressBar();
  } else {
    authSection.classList.remove("hidden");
    dashboardSection.classList.add("hidden");
    userInfoBadge.classList.add("hidden");
    userInfoBadge.classList.remove("flex");
    if (adminNavBtn) {
      adminNavBtn.classList.add("hidden");
      adminNavBtn.classList.remove("flex");
    }
  }
}

async function logout() {
  if (studentKeyRef) {
    studentKeyRef.off();
    studentKeyRef = null;
  }
  if (commentsListenerRef) {
    commentsListenerRef.off();
    commentsListenerRef = null;
  }
  if (auth.currentUser) {
    await auth.signOut();
  }
  localStorage.removeItem("campus_current_user");
  completedCoursesMap = {};
  studentNotesMap = {};
  activeCourseId = null;
  showToast("Vous avez été déconnecté.", "info");
  checkAuthSession();
}

// --- 6. SUIVI DE PROGRESSION, BADGES & CERTIFICAT ---
function updateProgressBar() {
  const progressText = document.getElementById("progressText");
  const progressBarFill = document.getElementById("progressBarFill");
  const rankBadge = document.getElementById("studentRankBadge");
  const certBtn = document.getElementById("openCertificateBtn");
  if (!progressText || !progressBarFill) return;

  const total = cachedCourses.length;
  if (total === 0) {
    progressText.textContent = "0% (0/0 module)";
    progressBarFill.style.width = "0%";
    return;
  }

  const completedCount = cachedCourses.filter((c) =>
    Boolean(completedCoursesMap[c.id]),
  ).length;
  const percentage = Math.round((completedCount / total) * 100);

  progressText.textContent = `${percentage}% (${completedCount}/${total} module${total > 1 ? "s" : ""})`;
  progressBarFill.style.width = `${percentage}%`;

  if (rankBadge) {
    if (percentage === 100) {
      rankBadge.innerHTML = `<i class="fa-solid fa-crown"></i> Développeur Certifié`;
    } else if (percentage >= 50) {
      rankBadge.innerHTML = `<i class="fa-solid fa-fire"></i> Apprenti Confirmé`;
    } else {
      rankBadge.innerHTML = `<i class="fa-solid fa-seedling"></i> Débutant Motivé`;
    }
  }

  if (certBtn) {
    if (percentage === 100 && total > 0) {
      certBtn.classList.remove("hidden");
    } else {
      certBtn.classList.add("hidden");
    }
  }
}

function openCertificateModal() {
  const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
  document.getElementById("certStudentName").textContent = currentUser
    ? currentUser.name
    : "Étudiant";
  document.getElementById("certLicenseCode").textContent = currentUser
    ? currentUser.code
    : "DEMO";
  document.getElementById("certDate").textContent =
    new Date().toLocaleDateString("fr-FR", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  document.getElementById("certificateModal").classList.remove("hidden");
}

function closeCertificateModal() {
  document.getElementById("certificateModal").classList.add("hidden");
}

async function toggleCourseCompletion() {
  if (!activeCourseId) return;
  const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
  if (!currentUser || currentUser.isAdmin) {
    showToast(
      "Connectez-vous avec une clé étudiante pour valider un module.",
      "info",
    );
    return;
  }

  const isCurrentlyDone = Boolean(completedCoursesMap[activeCourseId]);
  const ref = db.ref(
    `campus_keys/${currentUser.code}/completedCourses/${activeCourseId}`,
  );

  if (isCurrentlyDone) {
    await ref.remove();
    showToast("Module marqué comme non terminé.", "info");
  } else {
    await ref.set(true);
    showToast("Bravo ! Module validé.", "success");
  }
}

function updateCompleteButtonUI(courseId) {
  const btn = document.getElementById("toggleCompleteBtn");
  if (!btn) return;

  const isDone = Boolean(completedCoursesMap[courseId]);
  if (isDone) {
    btn.className =
      "w-full py-2.5 px-4 rounded-xl text-xs font-bold border transition flex items-center justify-center gap-2 bg-emerald-500/15 border-emerald-500/40 text-emerald-400";
    btn.innerHTML = `<i class="fa-solid fa-circle-check"></i><span>Module terminé (Cliquer pour annuler)</span>`;
  } else {
    btn.className =
      "w-full py-2.5 px-4 rounded-xl text-xs font-bold border transition flex items-center justify-center gap-2 bg-slate-800 border-slate-700 text-slate-200 hover:border-emerald-500";
    btn.innerHTML = `<i class="fa-regular fa-circle-check"></i><span>Marquer ce module comme terminé</span>`;
  }
}

function loadCourses() {
  const container = document.getElementById("coursesContainer");
  const courseCount = document.getElementById("courseCount");
  const searchInput = document.getElementById("searchCourseInput");
  const categorySelect = document.getElementById("filterCategorySelect");

  const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : "";
  const selectedCategory = categorySelect ? categorySelect.value : "ALL";

  const filteredCourses = cachedCourses.filter((course) => {
    const title = (course.title || "").toLowerCase();
    const desc = (course.desc || course.description || "").toLowerCase();
    const category = course.category || "Général";
    return (
      (title.includes(searchTerm) || desc.includes(searchTerm)) &&
      (selectedCategory === "ALL" || category === selectedCategory)
    );
  });

  if (courseCount)
    courseCount.textContent = `(${filteredCourses.length} formation${filteredCourses.length > 1 ? "s" : ""})`;
  if (!container) return;

  container.innerHTML = "";

  if (filteredCourses.length === 0) {
    container.innerHTML = `
      <div class="col-span-full text-center py-12 bg-slate-900/50 border border-slate-800 rounded-2xl">
        <i class="fa-solid fa-folder-open text-slate-600 text-3xl mb-2"></i>
        <p class="text-sm text-slate-400">Aucune formation ne correspond à votre recherche.</p>
      </div>
    `;
    return;
  }

  filteredCourses.forEach((course, index) => {
    const isCompleted = Boolean(completedCoursesMap[course.id]);
    const hasNote = Boolean(studentNotesMap[course.id]);
    const statusBadge = isCompleted
      ? `<span class="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1"><i class="fa-solid fa-check"></i> Terminé</span>`
      : `<i class="fa-solid fa-lock-open text-slate-500 text-xs"></i>`;

    const noteIndicator = hasNote
      ? `<span class="text-amber-400" title="Vous avez une note sur ce cours"><i class="fa-solid fa-note-sticky"></i></span>`
      : "";

    container.innerHTML += `
      <div style="animation-delay: ${index * 60}ms" class="animate-card course-card-glow bg-slate-900 border ${isCompleted ? "border-emerald-500/30" : "border-slate-800"} rounded-2xl p-5 flex flex-col justify-between hover:border-amber-500/50 group shadow-lg">
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="bg-amber-500/10 text-amber-400 border border-amber-500/20 text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">${course.category || "Général"}</span>
            <div class="flex items-center gap-2">
              ${noteIndicator}
              ${statusBadge}
            </div>
          </div>
          <h4 class="font-bold text-white text-base group-hover:text-amber-400 transition">${course.title || ""}</h4>
          <p class="text-xs text-slate-400 leading-relaxed">${course.desc || course.description || ""}</p>
        </div>
        <div class="pt-4 border-t border-slate-800 mt-4 flex items-center justify-between">
          <span class="text-[10px] text-slate-500 font-mono"><i class="fa-solid fa-circle-play"></i> Module Vidéo & PDF</span>
          <button onclick="openCourseViewer('${course.id}')" class="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold px-3.5 py-2 rounded-xl text-xs transition flex items-center gap-1.5 shadow-md">
            <span>Accéder</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      </div>
    `;
  });
}

// --- 7. LECTEUR DE COURS, NOTES PERSONNELLES & COMMENTAIRES ---
function openCourseViewer(courseId) {
  const course = cachedCourses.find((c) => String(c.id) === String(courseId));
  if (!course) return;

  activeCourseId = String(course.id);
  const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
  const userName = currentUser ? currentUser.name : "Étudiant";
  const userCode = currentUser ? currentUser.code : "DEMO";

  document.getElementById("modalCourseTitle").textContent = course.title;
  document.getElementById("modalCourseCategory").textContent =
    course.category || "Général";
  document.getElementById("modalCourseDesc").textContent =
    course.desc || course.description || "";
  document.getElementById("watermarkUser").textContent =
    `${userName} (${userCode})`;

  // Charger la note personnelle de l'étudiant pour ce cours
  const noteInput = document.getElementById("studentPersonalNote");
  const noteStatus = document.getElementById("noteSaveStatus");
  if (noteInput) {
    noteInput.value = studentNotesMap[activeCourseId] || "";
  }
  const localBackupKey = `campus_note_backup_${userCode}_${activeCourseId}`;
  if (noteInput && !noteInput.value) {
    noteInput.value = localStorage.getItem(localBackupKey) || "";
  }
  if (noteStatus) {
    noteStatus.textContent = "Synchronisé avec votre clé";
  }

  const pdfBtn = document.getElementById("modalPdfBtn");
  const rawPdfUrl = (course.pdfUrl || course.pdf || "").trim();

  if (rawPdfUrl && rawPdfUrl !== "#") {
    pdfBtn.href = rawPdfUrl;
    pdfBtn.classList.remove("opacity-50", "pointer-events-none");
    pdfBtn.innerHTML = `<i class="fa-solid fa-up-right-from-square text-amber-400"></i><span>Consulter le PDF</span>`;
  } else {
    pdfBtn.removeAttribute("href");
    pdfBtn.classList.add("opacity-50", "pointer-events-none");
    pdfBtn.innerHTML = `<i class="fa-solid fa-ban text-slate-400"></i><span>PDF indisponible</span>`;
  }

  updateCompleteButtonUI(activeCourseId);
  listenToCourseComments(activeCourseId);

  const videoContainer = document.getElementById("videoContainer");
  let videoSrc = (course.videoUrl || course.video || "").trim();

  if (videoSrc.includes("watch?v=")) {
    const videoId = videoSrc.split("watch?v=")[1].split("&")[0];
    videoSrc = `https://www.youtube.com/embed/${videoId}`;
  } else if (videoSrc.includes("youtu.be/")) {
    const videoId = videoSrc.split("youtu.be/")[1].split("?")[0];
    videoSrc = `https://www.youtube.com/embed/${videoId}`;
  }

  const watermarkBadge = `
    <div class="watermark-overlay flex items-center gap-1.5">
      <i class="fa-solid fa-shield-halved"></i>
      <span>${userName} • ${userCode}</span>
    </div>
  `;

  if (videoSrc.includes("youtube.com/embed/")) {
    const cleanEmbedUrl = videoSrc.split("?")[0];

    videoContainer.innerHTML = `
      <iframe 
        src="${cleanEmbedUrl}?rel=0" 
        class="w-full h-full absolute inset-0 border-0" 
        referrerpolicy="strict-origin-when-cross-origin"
        allowfullscreen 
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share">
      </iframe>
      ${watermarkBadge}
    `;
  } else {
    videoContainer.innerHTML = `
      <div class="flex flex-col items-center justify-center h-full p-6 text-center space-y-4">
        <i class="fa-solid fa-triangle-exclamation text-amber-500 text-3xl"></i>
        <p class="text-xs text-slate-300">Format de vidéo non pris en charge en lecture directe.</p>
        <a href="${videoSrc}" target="_blank" rel="noopener noreferrer" class="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold px-4 py-2.5 rounded-xl text-xs flex items-center gap-2 transition">
          <i class="fa-brands fa-youtube"></i> Ouvrir sur YouTube
        </a>
      </div>
    `;
  }

  document.getElementById("courseViewerModal").classList.remove("hidden");
}
function updateNextCourseButton(currentId) {
  const btn = document.getElementById("nextCourseBtn");
  if (!btn) return;
  const idx = cachedCourses.findIndex(
    (c) => String(c.id) === String(currentId),
  );
  const hasNext = idx !== -1 && idx < cachedCourses.length - 1;
  btn.classList.toggle("hidden", !hasNext);
  btn.classList.toggle("flex", hasNext);
}

function openNextCourse() {
  if (!activeCourseId) return;
  const idx = cachedCourses.findIndex(
    (c) => String(c.id) === String(activeCourseId),
  );
  if (idx !== -1 && idx < cachedCourses.length - 1) {
    openCourseViewer(cachedCourses[idx + 1].id);
  }
}
async function saveStudentNote() {
  if (!activeCourseId) return;
  const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
  if (!currentUser || currentUser.isAdmin) {
    showToast(
      "Connectez-vous avec une clé étudiante pour sauvegarder des notes.",
      "info",
    );
    return;
  }

  const noteInput = document.getElementById("studentPersonalNote");
  const noteStatus = document.getElementById("noteSaveStatus");
  const text = noteInput ? noteInput.value.trim() : "";
  const localBackupKey = `campus_note_backup_${currentUser.code}_${activeCourseId}`;

  try {
    if (text) {
      localStorage.setItem(localBackupKey, text);
      studentNotesMap[activeCourseId] = text;
    } else {
      localStorage.removeItem(localBackupKey);
      delete studentNotesMap[activeCourseId];
    }

    const noteRef = db.ref(
      `campus_keys/${currentUser.code}/notes/${activeCourseId}`,
    );
    if (text) {
      await noteRef.set(text);
    } else {
      await noteRef.remove();
    }

    if (noteStatus) {
      noteStatus.textContent = "Note enregistrée !";
    }
    loadCourses();
    showToast("Note personnelle sauvegardée.", "success");
  } catch (err) {
    console.error("Erreur sauvegarde note :", err);
    if (noteStatus) {
      noteStatus.textContent = "Sauvé localement (synchro à vérifier)";
    }
    showToast(
      "Note gardée sur cet appareil, mais la synchro en ligne a échoué.",
      "error",
    );
  }
}

function closeCourseViewer() {
  document.getElementById("courseViewerModal").classList.add("hidden");
  document.getElementById("videoContainer").innerHTML = "";
  if (commentsListenerRef) {
    commentsListenerRef.off();
    commentsListenerRef = null;
  }
  activeCourseId = null;
}

function listenToCourseComments(courseId) {
  if (commentsListenerRef) commentsListenerRef.off();
  commentsListenerRef = db.ref(`courseComments/${courseId}`);

  commentsListenerRef.on("value", (snapshot) => {
    const listContainer = document.getElementById("courseCommentsList");
    if (!listContainer) return;

    const data = snapshot.val();
    const comments = data
      ? Object.values(data).sort((a, b) => a.timestamp - b.timestamp)
      : [];
    const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
    const isAdmin = currentUser && currentUser.isAdmin;

    if (comments.length === 0) {
      listContainer.innerHTML = `<p class="text-xs text-slate-500 italic">Aucune question pour le moment. Soyez le premier à participer !</p>`;
      return;
    }

    listContainer.innerHTML = "";
    comments.forEach((c) => {
      const adminTag = c.isAdmin
        ? `<span class="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[9px] font-bold px-1.5 py-0.5 rounded uppercase">Formateur</span>`
        : "";
      const deleteBtn = isAdmin
        ? `<button type="button" onclick="deleteComment('${courseId}', '${c.id}')" class="text-slate-500 hover:text-red-400 text-[10px] ml-2" title="Supprimer"><i class="fa-solid fa-trash"></i></button>`
        : "";
      const totalCourses = cachedCourses.length;
      listContainer.innerHTML += `
        <div class="bg-slate-800/70 border ${c.isAdmin ? "border-amber-500/30" : "border-slate-700/60"} rounded-xl p-3 space-y-1">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-slate-200">${escapeHtml(c.author)}</span>
              ${adminTag}
            </div>
            <div class="flex items-center">
              <span class="text-[10px] text-slate-500">${c.date || ""}</span>
              ${deleteBtn}
            </div>
          </div>
          <p class="text-xs text-slate-300 leading-relaxed">${escapeHtml(c.text)}</p>
        </div>
      `;
    });
  });
}

async function handleAddComment(event) {
  event.preventDefault();
  if (!activeCourseId) return;

  const input = document.getElementById("newCommentInput");
  const text = input.value.trim();
  if (!text) return;

  const currentUser = JSON.parse(localStorage.getItem("campus_current_user"));
  const commentId = "msg_" + Date.now();

  await db.ref(`courseComments/${activeCourseId}/${commentId}`).set({
    id: commentId,
    author: currentUser ? currentUser.name : "Étudiant",
    isAdmin: Boolean(currentUser && currentUser.isAdmin),
    text: text,
    timestamp: Date.now(),
    date: new Date().toLocaleDateString("fr-FR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }),
  });

  input.value = "";
  showToast("Message publié.", "success");
}

async function deleteComment(courseId, commentId) {
  await db.ref(`courseComments/${courseId}/${commentId}`).remove();
  showToast("Message supprimé.", "info");
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// --- 8. PANNEAU ADMINISTRATEUR ---
function openAdminModal() {
  renderAdminCoursesList();
  renderAdminKeysList();
  document.getElementById("adminModal").classList.remove("hidden");
}

function closeAdminModal() {
  document.getElementById("adminModal").classList.add("hidden");
}

function switchAdminTab(tab) {
  const tabBtnCourse = document.getElementById("tabBtnCourse");
  const tabBtnKey = document.getElementById("tabBtnKey");
  const courseSection = document.getElementById("adminCourseSection");
  const keySection = document.getElementById("adminKeySection");

  if (tab === "course") {
    tabBtnCourse.className =
      "pb-2 text-xs font-bold text-amber-500 border-b-2 border-amber-500 transition";
    tabBtnKey.className =
      "pb-2 text-xs font-bold text-slate-400 hover:text-white transition";
    courseSection.classList.remove("hidden");
    keySection.classList.add("hidden");
  } else {
    tabBtnKey.className =
      "pb-2 text-xs font-bold text-amber-500 border-b-2 border-amber-500 transition";
    tabBtnCourse.className =
      "pb-2 text-xs font-bold text-slate-400 hover:text-white transition";
    keySection.classList.remove("hidden");
    courseSection.classList.add("hidden");
  }
}

async function handleAddCourse(event) {
  event.preventDefault();
  const title = document.getElementById("newCourseTitle").value.trim();
  const category = document.getElementById("newCourseCategory").value;
  const videoUrl = document.getElementById("newCourseVideo").value.trim();
  const pdfUrl = document.getElementById("newCoursePdf").value.trim();
  const description = document.getElementById("newCourseDesc").value.trim();

  const courseId = "c_" + Date.now();
  await db.ref(`coursesData/${courseId}`).set({
    id: courseId,
    title,
    category,
    videoUrl,
    pdfUrl,
    description,
    desc: description,
  });

  showToast("Formation publiée en ligne !", "success");
  document.getElementById("addCourseForm").reset();
}

async function deleteCourse(courseId) {
  await db.ref(`coursesData/${courseId}`).remove();
  showToast("Formation supprimée.", "info");
}

function renderAdminCoursesList() {
  const listContainer = document.getElementById("adminCoursesList");
  const statEl = document.getElementById("adminTotalCoursesStat");
  if (statEl) statEl.textContent = cachedCourses.length;
  if (!listContainer) return;

  listContainer.innerHTML = "";
  cachedCourses.forEach((course) => {
    listContainer.innerHTML += `
      <div class="flex items-center justify-between bg-slate-800/80 border border-slate-700/70 rounded-xl px-3 py-2 text-xs">
        <div class="truncate pr-2">
          <span class="font-semibold text-white block truncate">${course.title}</span>
          <span class="text-[10px] text-amber-400">${course.category}</span>
        </div>
        <button type="button" onclick="deleteCourse('${course.id}')" class="text-slate-400 hover:text-red-400 p-1.5 transition" title="Supprimer">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    `;
  });
}

async function handleAddKey(event) {
  event.preventDefault();
  const name = document.getElementById("newKeyName").value.trim();
  const code = document.getElementById("newKeyCode").value.trim().toUpperCase();

  await db.ref(`campus_keys/${code}`).set({
    name,
    active: true,
    isAdmin: false,
  });

  showToast(`Clé créée pour ${name} (${code})`, "success");
  document.getElementById("addKeyForm").reset();
}

function copyStudentKey(code) {
  navigator.clipboard.writeText(code);
  showToast(`Clé ${code} copiée dans le presse-papiers !`, "success");
}

async function toggleKeyStatus(code) {
  if (cachedKeys[code] && !cachedKeys[code].isAdmin) {
    const nextState = !cachedKeys[code].active;
    await db.ref(`campus_keys/${code}/active`).set(nextState);
    showToast(
      nextState ? `Clé ${code} réactivée.` : `Clé ${code} suspendue.`,
      "info",
    );
  }
}
async function resetKeyDevice(code) {
  if (cachedKeys[code] && !cachedKeys[code].isAdmin) {
    await db.ref(`campus_keys/${code}`).update({
      boundDeviceId: null,
      activeSessionToken: null,
    });
    showToast(`Appareil délié pour la clé ${code}.`, "success");
  }
}

async function deleteKey(code) {
  if (cachedKeys[code] && !cachedKeys[code].isAdmin) {
    await db.ref(`campus_keys/${code}`).remove();
    showToast(`Clé ${code} supprimée.`, "info");
  }
}
function copyWhatsAppInvite(code, studentName) {
  const portalUrl = "https://campus-academie.vercel.app";
  const message =
    `Bonjour ${studentName} ! Voici votre accès à CampusAcadémie :\n` +
    `• Lien : ${portalUrl}\n` +
    `• Clé d'accès : ${code}\n` +
    `Gardez cette clé personnelle et bon apprentissage !`;

  navigator.clipboard.writeText(message);
  showToast(`Message WhatsApp copié pour ${studentName}.`, "success");
}
function renderAdminKeysList() {
  const listContainer = document.getElementById("adminKeysList");
  const statEl = document.getElementById("adminTotalKeysStat");
  const entries = Object.entries(cachedKeys);
  const totalCourses = cachedCourses.length;
  if (statEl) statEl.textContent = entries.length;
  if (!listContainer) return;
  listContainer.innerHTML = "";
  entries.forEach(([code, info]) => {
    const completedCount = info.completedCourses
      ? Object.keys(info.completedCourses).length
      : 0;
    const pct =
      totalCourses > 0 ? Math.round((completedCount / totalCourses) * 100) : 0;
    const statusBadge = info.active
      ? `<span class="text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-full">Active</span>`
      : `<span class="text-[10px] bg-red-500/10 text-red-400 border border-red-500/20 px-2 py-0.5 rounded-full">Suspendue</span>`;

    listContainer.innerHTML += `
      <div class="flex items-center justify-between gap-2 bg-slate-800/80 border border-slate-700/70 rounded-xl px-3 py-2 text-xs">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-mono font-bold text-slate-200">${escapeHtml(code)}</span>
            ${statusBadge}
          </div>
          <span class="text-[10px] text-slate-400 block truncate">${escapeHtml(info.name || "")} • ${completedCount}/${totalCourses} (${pct}%)</span>
        </div>
        <div class="flex items-center gap-1 shrink-0">
        <button type="button" onclick="resetKeyDevice('${escapeHtml(code)}')" class="text-slate-400 hover:text-purple-400 p-1.5 transition" title="${info.boundDeviceId ? "Appareil lié — Cliquer pour réinitialiser" : "Aucun appareil lié"}">
            <i class="fa-solid ${info.boundDeviceId ? "fa-mobile-screen-button text-purple-400" : "fa-link-slash"}"></i>
          </button>
          <button type="button" onclick="copyWhatsAppInvite('${escapeHtml(code)}', '${escapeHtml(info.name || "Étudiant")}')" class="text-slate-400 hover:text-emerald-400 p-1.5 transition" title="Copier le message WhatsApp">
            <i class="fa-brands fa-whatsapp"></i>
          </button>
          <button type="button" onclick="copyStudentKey('${escapeHtml(code)}')" class="text-slate-400 hover:text-sky-400 p-1.5 transition" title="Copier la clé">
            <i class="fa-solid fa-copy"></i>
          </button>
          <button type="button" onclick="toggleKeyStatus('${escapeHtml(code)}')" class="text-slate-400 hover:text-amber-400 p-1.5 transition" title="Activer/Suspendre">
            <i class="fa-solid ${info.active ? "fa-ban" : "fa-check"}"></i>
          </button>
          <button type="button" onclick="deleteKey('${escapeHtml(code)}')" class="text-slate-400 hover:text-red-400 p-1.5 transition" title="Supprimer">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      </div>
    `;
  });
}

function generateRandomKey() {
  const randomStr = Math.random().toString(36).substring(2, 8).toUpperCase();
  document.getElementById("newKeyCode").value = `CAMPUS-2026-${randomStr}`;
}
