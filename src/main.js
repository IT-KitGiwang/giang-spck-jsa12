import '@fontsource/baloo-2/700.css';
import '@fontsource/baloo-2/800.css';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './styles.css';

import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured, missingFirebaseKeys } from './firebase.js';

/* ---------- Shared UI helpers ---------- */

const toast = document.querySelector('[data-toast]');
let toastTimer;

function showToast(message, type = 'info') {
  if (!toast) return;

  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle('toast--error', type === 'error');
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.classList.add('is-visible');
  toastTimer = window.setTimeout(() => {
    toast.classList.remove('is-visible');
  }, type === 'error' ? 7000 : 5000);
}

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- Sample pronunciation with the Web Speech API ---------- */

const speechSupported = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
let activeSpeakerButton = null;
let activeSpeakerTarget = null;

function getEnglishVoice() {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((voice) => /^en[-_]US$/i.test(voice.lang)) ||
    voices.find((voice) => /^en[-_]GB$/i.test(voice.lang)) ||
    voices.find((voice) => /^en/i.test(voice.lang))
  );
}

function stopSpeaking() {
  if (speechSupported) {
    window.speechSynthesis.cancel();
  }
  if (activeSpeakerTarget) {
    activeSpeakerTarget.classList.remove('is-speaking');
  }
  activeSpeakerButton = null;
  activeSpeakerTarget = null;
}

function handleSpeak(button) {
  if (!speechSupported) {
    showToast('Trình duyệt này không hỗ trợ phát âm mẫu. Hãy thử Chrome, Edge hoặc Safari.', 'error');
    return;
  }

  if (activeSpeakerButton === button) {
    stopSpeaking();
    return;
  }

  stopSpeaking();

  const target = button.closest('[data-audio-demo]') || button;
  const utterance = new SpeechSynthesisUtterance(button.dataset.speak || '');
  const voice = getEnglishVoice();

  utterance.lang = voice?.lang || 'en-US';
  if (voice) utterance.voice = voice;
  utterance.rate = 0.9;
  utterance.pitch = 1.03;

  utterance.onstart = () => {
    activeSpeakerButton = button;
    activeSpeakerTarget = target;
    target.classList.add('is-speaking');
  };

  utterance.onend = () => {
    if (activeSpeakerButton === button) {
      stopSpeaking();
    }
  };

  utterance.onerror = (event) => {
    if (event.error === 'interrupted' || event.error === 'canceled') return;
    if (activeSpeakerButton === button) {
      stopSpeaking();
    }
    showToast('Không phát được âm thanh mẫu. Hãy thử lại sau.', 'error');
  };

  window.speechSynthesis.speak(utterance);
}

document.querySelectorAll('[data-speak]').forEach((button) => {
  button.addEventListener('click', () => handleSpeak(button));
});

if (speechSupported) {
  // Some browsers load the voice list asynchronously.
  window.speechSynthesis.getVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', () => window.speechSynthesis.getVoices());
}

/* ---------- Mini quiz ---------- */

document.querySelectorAll('[data-quiz]').forEach((quiz) => {
  const options = [...quiz.querySelectorAll('.quiz__option')];
  const feedback = quiz.querySelector('[data-quiz-feedback]');

  options.forEach((option) => {
    option.addEventListener('click', () => {
      const isCorrect = option.dataset.correct === 'true';

      options.forEach((item) => item.classList.remove('is-correct', 'is-wrong'));
      option.classList.add(isCorrect ? 'is-correct' : 'is-wrong');

      if (!feedback) return;

      feedback.classList.toggle('is-correct', isCorrect);
      feedback.classList.toggle('is-wrong', !isCorrect);
      feedback.textContent = isCorrect
        ? 'Chính xác! “She goes to school every day.”'
        : 'Chưa đúng. Chủ ngữ “She” là số ít nên động từ thêm “-es” nhé.';
    });
  });
});

/* ---------- Google sign-in with Firebase Authentication ---------- */

const authTriggers = [...document.querySelectorAll('[data-auth-trigger]')];
const loginButton = document.querySelector('[data-auth-login]');
const signedInArea = document.querySelector('[data-auth-signed-in]');
const signOutButton = document.querySelector('[data-sign-out]');
const userAvatar = document.querySelector('[data-user-avatar]');
const userName = document.querySelector('[data-user-name]');
const signinNote = document.querySelector('#signin-note');

let currentUser = null;
let authBusy = false;

const authErrorMessages = {
  'auth/popup-closed-by-user': 'Bạn đã đóng cửa sổ đăng nhập Google.',
  'auth/cancelled-popup-request': 'Một cửa sổ đăng nhập khác đang mở. Hãy thử lại sau khi đóng cửa sổ đó.',
  'auth/popup-blocked': 'Trình duyệt đã chặn cửa sổ đăng nhập. Hãy cho phép cửa sổ bật lên rồi thử lại.',
  'auth/unauthorized-domain':
    'Tên miền này chưa được thêm vào Firebase Authentication (Authorized domains).',
  'auth/operation-not-allowed':
    'Google chưa được bật làm phương thức đăng nhập trong Firebase Authentication.',
  'auth/network-request-failed': 'Không kết nối được tới Google. Hãy kiểm tra mạng rồi thử lại.',
  'auth/account-exists-with-different-credential':
    'Email này đã được dùng với phương thức đăng nhập khác.',
  'auth/invalid-api-key': 'Cấu hình Firebase chưa đúng. Hãy kiểm tra lại các biến VITE_FIREBASE_*.',
  'auth/configuration-not-found': 'Firebase Authentication chưa được cấu hình cho dự án này.',
};

function handleAuthError(error) {
  const message =
    authErrorMessages[error?.code] || 'Không thể đăng nhập bằng Google. Vui lòng thử lại.';
  console.error('Google sign-in failed:', error);
  showToast(message, 'error');
}

function setAuthBusy(busy) {
  authBusy = busy;

  authTriggers.forEach((button) => {
    button.disabled = busy;
    button.classList.toggle('is-loading', busy);
    button.setAttribute('aria-busy', String(busy));
  });

  if (signOutButton) {
    signOutButton.disabled = busy;
  }
}

function getDisplayName(user) {
  return user?.displayName || user?.email?.split('@')[0] || 'bạn';
}

function updateAuthUI(user) {
  const signedIn = Boolean(user);

  if (loginButton) loginButton.hidden = signedIn;
  if (signedInArea) signedInArea.hidden = !signedIn;

  if (user) {
    const name = getDisplayName(user);
    if (userName) {
      userName.textContent = name;
      userName.title = user.email || name;
    }

    if (userAvatar) {
      userAvatar.textContent = '';
      userAvatar.style.backgroundImage = '';

      const photo = typeof user.photoURL === 'string' ? user.photoURL : '';
      if (/^https?:\/\//i.test(photo)) {
        userAvatar.style.backgroundImage = `url("${photo.replace(/"/g, '%22')}")`;
      } else {
        userAvatar.textContent = name.charAt(0).toUpperCase();
      }
    }

    if (signinNote) {
      signinNote.textContent = `Chào ${name}, bạn đã đăng nhập bằng Google.`;
    }
  } else {
    if (userName) {
      userName.textContent = '';
      userName.removeAttribute('title');
    }
    if (userAvatar) {
      userAvatar.textContent = '';
      userAvatar.style.backgroundImage = '';
    }
    if (signinNote) {
      signinNote.textContent = 'Đăng nhập bằng Google, không cần tạo thêm mật khẩu.';
    }
  }
}

async function startGoogleSignIn() {
  if (!auth || !googleProvider) {
    showToast(
      'Đăng nhập Google chưa được cấu hình. Hãy thêm thông tin Firebase vào file .env.local rồi tải lại trang.',
      'error',
    );
    return;
  }

  setAuthBusy(true);

  try {
    const result = await signInWithPopup(auth, googleProvider);
    if (result?.user) {
      showToast(`Chào ${getDisplayName(result.user)}! Bạn đã đăng nhập bằng Google.`);
    }
  } catch (error) {
    const redirectFallback = new Set([
      'auth/popup-blocked',
      'auth/operation-not-supported-in-this-environment',
    ]);

    if (redirectFallback.has(error?.code)) {
      try {
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (redirectError) {
        handleAuthError(redirectError);
      }
    } else {
      handleAuthError(error);
    }
  } finally {
    setAuthBusy(false);
  }
}

authTriggers.forEach((button) => {
  button.addEventListener('click', () => {
    if (authBusy) return;

    if (currentUser) {
      showToast(`Chào ${getDisplayName(currentUser)}! Chọn một kỹ năng bên dưới để bắt đầu nhé.`);
      document.getElementById('features')?.scrollIntoView({
        behavior: prefersReducedMotion.matches ? 'auto' : 'smooth',
        block: 'start',
      });
      return;
    }

    startGoogleSignIn();
  });
});

signOutButton?.addEventListener('click', async () => {
  if (!auth || authBusy) return;

  setAuthBusy(true);
  try {
    await signOut(auth);
    showToast('Bạn đã đăng xuất.');
  } catch (error) {
    console.error('Sign-out failed:', error);
    showToast('Không thể đăng xuất. Vui lòng thử lại.', 'error');
  } finally {
    setAuthBusy(false);
  }
});

if (auth) {
  onAuthStateChanged(
    auth,
    (user) => {
      currentUser = user;
      updateAuthUI(user);
    },
    (error) => handleAuthError(error),
  );

  getRedirectResult(auth)
    .then((result) => {
      if (result?.user) {
        showToast(`Chào ${getDisplayName(result.user)}! Bạn đã đăng nhập bằng Google.`);
      }
    })
    .catch(handleAuthError);
} else {
  updateAuthUI(null);
  console.warn(
    `Firebase Authentication chưa được cấu hình. Thiếu biến môi trường: ${missingFirebaseKeys
      .map((key) => `VITE_FIREBASE_${key.replace(/([A-Z])/g, '_$1').toUpperCase()}`)
      .join(', ') || 'không rõ'}. Xem README để thiết lập.`,
  );
}
