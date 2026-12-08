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
        // O backend devolve só os tokens (sem "user"); evita gravar a string "undefined"
        if (data.user) localStorage.setItem('user', JSON.stringify(data.user));
        
        return { success: true, data };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// ========================================
// Consentimento LGPD (pós-login)
// ========================================

// Pós-login: consulta GET /consent/status (via consentManager.init()) e, para cada
// finalidade ainda não consentida, abre o modal do consent-manager.js.
// Só redireciona depois que o usuário responder a todos os modais.
// Recusar uma finalidade não bloqueia o acesso (as funções manuais seguem disponíveis).
async function completeLogin(redirectUrl = 'dashboard.html') {
    try {
        if (typeof consentManager === 'undefined') {
            throw new Error('consentManager não carregado (js/consent-manager.js)');
        }

        // init() captura os próprios erros; initialized só vira true se a consulta deu certo
        await consentManager.init();
        if (!consentManager.initialized) {
            throw new Error('Não foi possível carregar o status de consentimento');
        }

        const pending = consentManager.purposes.filter(
            p => !consentManager.consents[p.purpose]?.granted
        );

        for (const p of pending) {
            await consentManager.checkConsent(p.purpose);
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
