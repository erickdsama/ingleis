import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import "./styles.css";
import { api, type UserProfile } from "./api/client";
import { auth } from "./lib/auth";
import { setLang, t, useLang } from "./lib/i18n";
import Skills from "./pages/Skills";
import SkillDetail from "./pages/SkillDetail";
import Plan from "./pages/Plan";
import Tips from "./pages/Tips";
import Drill from "./pages/Drill";
import Situations from "./pages/Situations";
import Shadowing from "./pages/Shadowing";
import Keys from "./pages/Keys";
import Spending from "./pages/Spending";
import NewsSources from "./pages/NewsSources";
import TipPage from "./pages/TipPage";
import History from "./pages/History";
import Home from "./pages/Home";
import Lab from "./pages/Lab";
import LabHome from "./pages/LabHome";
import Login from "./pages/Login";
import MicTest from "./pages/MicTest";
import Onboarding from "./pages/Onboarding";
import Practice from "./pages/Practice";
import Profile from "./pages/Profile";
import Results from "./pages/Results";
import Review from "./pages/Review";
import Room from "./pages/Room";
import Summary from "./pages/Summary";
import Meeting from "./pages/Meeting";
import MeetingUpload from "./pages/MeetingUpload";

/** Signed-in area: loads the profile once and sends unfinished onboarding to its flow. */
function App() {
  const loc = useLocation();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const lang = useLang();

  useEffect(() => {
    if (!auth.token()) return;
    api<UserProfile>("/v1/profile").then(setProfile).catch(() => setFailed(true));
  }, []);

  // The profile decides the interface language (it moves to English as the level rises).
  useEffect(() => {
    if (profile) setLang(profile.ui_language);
  }, [profile]);

  if (!auth.token()) return <Navigate to="/login" replace />;
  if (failed) return <main className="screen"><p className="error">{t("No pude hablar con el servidor. Recarga en un momento.", "I couldn't reach the server. Reload in a moment.")}</p></main>;
  if (!profile) return <main className="screen" />;
  if (!profile.onboarded && loc.pathname !== "/onboarding") return <Navigate to="/onboarding" replace />;

  // Wait for the language to follow the profile, then remount on a change so every screen
  // (and the labels the API sends) comes back in the new language.
  if (lang !== profile.ui_language) return <main className="screen" />;
  return (
    <Routes key={lang}>
      <Route path="/" element={<Home profile={profile} />} />
      <Route path="/onboarding" element={<Onboarding profile={profile} onDone={setProfile} />} />
      <Route path="/perfil" element={<Profile profile={profile} onChange={setProfile} />} />
      <Route path="/practicar" element={<Practice />} />
      <Route path="/repaso" element={<Review />} />
      <Route path="/historial" element={<History />} />
      <Route path="/habilidades" element={<Skills />} />
      <Route path="/habilidades/:key" element={<SkillDetail />} />
      <Route path="/plan" element={<Plan />} />
      <Route path="/tips" element={<Tips />} />
      <Route path="/tips/:id" element={<TipPage />} />
      <Route path="/tips/:id/drill" element={<Drill />} />
      <Route path="/practicar/situaciones" element={<Situations />} />
      <Route path="/practicar/shadowing" element={<Shadowing />} />
      <Route path="/perfil/llaves" element={<Keys />} />
      <Route path="/practicar/junta" element={<MeetingUpload />} />
      <Route path="/junta/:id" element={<Meeting />} />
      <Route path="/perfil/gastos" element={<Spending />} />
      <Route path="/perfil/noticias" element={<NewsSources />} />
      <Route path="/sesion/:id" element={<Room />} />
      <Route path="/sesion/:id/resumen" element={<Summary />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** Every screen starts at the top (the browser keeps the old scroll position otherwise). */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route path="/login" element={<Login />} />
        {/* Phase 0 lab: no account needed, guarded by LAB_ACCESS_CODE when exposed. */}
        <Route path="/fase0" element={<LabHome />} />
        <Route path="/lab" element={<Lab />} />
        <Route path="/mic" element={<MicTest />} />
        <Route path="/results" element={<Results />} />
        <Route path="/*" element={<App />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
