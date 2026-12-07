import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { AuthProvider, homeFor, RequireAuth, useAuth } from './auth';
import { Layout } from './components/Layout';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import { LecturerHome, LecturerPollPage } from './pages/LecturerPages';
import { JoinPage, StudentHome, StudentPollPage } from './pages/StudentPages';

function Home() {
  const { user } = useAuth();
  return <Navigate to={user ? homeFor(user.role) : '/login'} replace />;
}

function NotFound() {
  return (
    <section className="card narrow">
      <h1>Page not found</h1>
      <Link to="/">Go to start page</Link>
    </section>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Layout>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route path="/lecturer" element={<RequireAuth role="lecturer"><LecturerHome /></RequireAuth>} />
            <Route path="/lecturer/polls/:id" element={<RequireAuth role="lecturer"><LecturerPollPage /></RequireAuth>} />

            <Route path="/student" element={<RequireAuth role="student"><StudentHome /></RequireAuth>} />
            <Route path="/join/:code" element={<RequireAuth role="student"><JoinPage /></RequireAuth>} />
            <Route path="/poll/:id" element={<RequireAuth role="student"><StudentPollPage /></RequireAuth>} />

            <Route path="/dashboard" element={<DashboardPage />} />

            <Route path="*" element={<NotFound />} />
          </Routes>
        </Layout>
      </AuthProvider>
    </BrowserRouter>
  );
}
