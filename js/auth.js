// ========================================
// Authentication Functions - iNurseApp
// ========================================

// Protect page - redirect if not authenticated
function protectPage() {
    if (!API.isAuthenticated()) {
        window.location.href = 'login.html';
    }
}

// Redirect if already authenticated
function redirectIfAuthenticated() {
    if (API.isAuthenticated()) {
        window.location.href = 'dashboard.html';
    }
}

// Login function
async function login(email, password) {
    try {
        const response = await fetch(API_BASE_URL + '/auth/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ email, password })
        });
        
        const data = await response.json();
        
        if (!response.ok) {
            throw new Error(data.detail || 'Erro ao fazer login');
        }
        
        // Save token and user data
        localStorage.setItem('access_token', data.access_token);
        localStorage.setItem('user', JSON.stringify(data.user));
        
        return { success: true, data };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// ========================================
// Consentimento LGPD (pós-login)
// ========================================

// Verifica se alguma finalidade ainda não foi consentida.
// Aceita os formatos: { all_consented }, { pending: [] } ou { purposes|finalidades|consents: [] }
function hasPendingConsent(status) {
    if (!status) return false;

    if (typeof status.all_consented === 'boolean') {
        return !status.all_consented;
    }

    const pending = status.pending || status.pendentes;
    if (Array.isArray(pending)) {
        return pending.length > 0;
    }

    const purposes = status.purposes || status.finalidades || status.consents;
    if (Array.isArray(purposes)) {
        return purposes.some(p => !(p.consented ?? p.consentido ?? p.granted));
    }

    return false;
}

// Consulta GET /consent/status (API_BASE_URL já inclui /api/v1)
async function fetchConsentStatus() {
    const response = await API.get('/consent/status');
    if (!response || !response.ok) {
        throw new Error('Erro ao consultar status de consentimento');
    }
    return response.json();
}

// Abre o modal do consent-manager.js e resolve quando o usuário concluir
function openConsentModal(status, mode = 'first-login') {
    return new Promise((resolve) => {
        if (typeof ConsentManager === 'undefined' || typeof ConsentManager.open !== 'function') {
            console.error('ConsentManager não carregado (js/consent-manager.js)');
            resolve();
            return;
        }
        ConsentManager.open({ status, mode, onComplete: resolve });
    });
}

// Pós-login: verifica consentimento (abrindo o modal se necessário) e só então redireciona
async function completeLogin(redirectUrl = 'dashboard.html') {
    try {
        const status = await fetchConsentStatus();
        if (hasPendingConsent(status)) {
            await openConsentModal(status, 'first-login');
        }
    } catch (error) {
        // Não bloqueia o acesso se a consulta falhar; o usuário ainda pode
        // revisar os consentimentos em "Privacidade e Consentimento" no dashboard.
        console.error('Falha na verificação de consentimento:', error);
    }
    window.location.href = redirectUrl;
}

// Register function
async function register(userData) {
    try {
        const response = await fetch(API_BASE_URL + '/auth/register', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(userData)
        });
        
        const data = await response.json();
        
        if (!response.ok) {
            throw new Error(data.detail || 'Erro ao criar conta');
        }
        
        return { success: true, data };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Get current user profile
async function getCurrentUser() {
    try {
        const response = await API.get('/users/me');
        
        if (!response.ok) {
            throw new Error('Erro ao buscar perfil');
        }
        
        const user = await response.json();
        
        // Update local storage
        localStorage.setItem('user', JSON.stringify(user));
        
        return { success: true, user };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Update user profile
async function updateProfile(userData) {
    try {
        const response = await API.put('/users/me', userData);
        
        if (!response.ok) {
            throw new Error('Erro ao atualizar perfil');
        }
        
        const user = await response.json();
        
        // Update local storage
        localStorage.setItem('user', JSON.stringify(user));
        
        return { success: true, user };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Change password
async function changePassword(currentPassword, newPassword) {
    try {
        const response = await API.post('/auth/change-password', {
            current_password: currentPassword,
            new_password: newPassword
        });
        
        if (!response.ok) {
            throw new Error('Erro ao alterar senha');
        }
        
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Logout function
function logout() {
    localStorage.removeItem('access_token');
    localStorage.removeItem('user');
    window.location.href = 'login.html';
}
