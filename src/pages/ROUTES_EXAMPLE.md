Wrap your app once in <AuthProvider>, then add routes (adapt paths to your router):

```jsx
import { AuthProvider } from './hooks/useAuth.jsx';
import RequireAuth from './components/RequireAuth.jsx';
import Authentication from './pages/Authentication.jsx';
import AccountProfile from './pages/AccountProfile.jsx';
import Admin from './pages/Admin.jsx';

<AuthProvider>
  <Routes>
    <Route path="/login"   element={<Authentication />} />
    <Route path="/profile" element={<RequireAuth><AccountProfile /></RequireAuth>} />
    <Route path="/admin"   element={<RequireAuth admin><Admin /></RequireAuth>} />
    <Route path="/pos"     element={<RequireAuth perm="sell"><PosPage /></RequireAuth>} />
  </Routes>
</AuthProvider>
```
Make yourself admin once: Firebase console → Firestore → collection `admins` → add a document whose ID is your Auth UID.
