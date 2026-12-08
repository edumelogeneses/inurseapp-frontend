// ========================================
// API Configuration - iNurseApp
// ========================================

const API_BASE_URL = 'https://web-production-6e0b1ea9.up.railway.app/api/v1';

// API Helper Functions
const API = {
    // Get auth token
    getToken() {
        return localStorage.getItem('access_token');
    },
    
    // Get user data
    getUser() {
        const user = localStorage.getItem('user');
        return user ? JSON.parse(user) : null;
    },
    
    // Check if user is authenticated
    isAuthenticated() {
        return !!this.getToken();
    },
    
    // Logout
    logout() {
        if (typeof VaultSession !== 'undefined') VaultSession.clear();
        localStorage.removeItem('access_token');
        localStorage.removeItem('user');
        window.location.href = 'login.html';
    },
    
    // Make authenticated request
    async request(endpoint, options = {}) {
        const token = this.getToken();
        
        const config = {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...options.headers,
            }
        };
        
        if (token) {
            config.headers['Authorization'] = `Bearer ${token}`;
        }
        
        const response = await fetch(API_BASE_URL + endpoint, config);
        
        // Se não autorizado, fazer logout
        if (response.status === 401) {
            this.logout();
            return;
        }
        
        return response;
    },
    
    // GET request
    async get(endpoint) {
        return this.request(endpoint, { method: 'GET' });
    },
    
    // POST request
    async post(endpoint, data) {
        return this.request(endpoint, {
            method: 'POST',
            body: JSON.stringify(data)
        });
    },
    
    // PUT request
    async put(endpoint, data) {
        return this.request(endpoint, {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    },
    
    // DELETE request
    async delete(endpoint) {
        return this.request(endpoint, { method: 'DELETE' });
    },
    
    // Upload file
    async upload(endpoint, file) {
        const token = this.getToken();
        const formData = new FormData();
        formData.append('file', file);
        
        const response = await fetch(API_BASE_URL + endpoint, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`
            },
            body: formData
        });
        
        return response;
    }
};

/**
 * API Request helper (usado pelo dashboard)
 * @param {string} endpoint - Endpoint relativo a API_BASE_URL, que JÁ inclui /api/v1
 *                            (ex: '/notes/' — com a barra final, como definido no backend)
 * @param {string} method - Método HTTP (GET, POST, PUT, DELETE)
 * @param {Object|FormData} data - Dados a enviar (opcional)
 * @param {boolean} isFormData - Se os dados são FormData (para upload)
 * @param {Object} extraHeaders - Headers adicionais (ex: { 'X-Vault-Pin': pin })
 *
 * Erros: lança ApiError (status, code, detail). SOMENTE o 401 (token inválido)
 * desloga; 403 com code (VAULT_*, CONSENT_REQUIRED) NÃO desloga e deve ser
 * tratado pelo chamador (ver js/vault.js e dashboard.js).
 */
class ApiError extends Error {
    constructor(message, { status = null, code = null, detail = null } = {}) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.code = code;
        this.detail = detail;
    }
}

/** Extrai { message, code } do `detail` do FastAPI (string | {code,message} | lista 422). */
function parseErrorDetail(errorData, status) {
    const detail = errorData && errorData.detail;
    if (typeof detail === 'string') return { message: detail, code: null, detail };
    if (Array.isArray(detail)) {
        const msg = detail.map(d => d && d.msg).filter(Boolean).join('; ');
        return { message: msg || `Erro HTTP ${status}`, code: null, detail };
    }
    if (detail && typeof detail === 'object') {
        return { message: detail.message || `Erro HTTP ${status}`, code: detail.code || null, detail };
    }
    return { message: (errorData && errorData.message) || `Erro HTTP ${status}`, code: null, detail: null };
}

async function apiRequest(endpoint, method = 'GET', data = null, isFormData = false, extraHeaders = null) {
    const token = localStorage.getItem('access_token');
    
    const config = {
        method,
        headers: {}
    };

    if (token) {
        config.headers['Authorization'] = `Bearer ${token}`;
    }

    if (extraHeaders) {
        Object.assign(config.headers, extraHeaders);
    }

    if (data) {
        if (isFormData) {
            config.body = data;
        } else {
            config.headers['Content-Type'] = 'application/json';
            config.body = JSON.stringify(data);
        }
    }

    try {
        const response = await fetch(API_BASE_URL + endpoint, config);

        // 401 = token inválido/expirado (o backend não usa 401 para cofre/consentimento)
        if (response.status === 401) {
            if (typeof VaultSession !== 'undefined') VaultSession.clear();
            localStorage.removeItem('access_token');
            localStorage.removeItem('refresh_token');
            window.location.href = '/login.html';
            throw new ApiError('Sessão expirada. Faça login novamente.', { status: 401 });
        }

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            const { message, code, detail } = parseErrorDetail(errorData, response.status);
            throw new ApiError(message, { status: response.status, code, detail });
        }

        return await response.json();
    } catch (error) {
        console.error('API Request Error:', error);
        throw error;
    }
}

// Show loading spinner
function showLoading(message = 'Carregando...') {
    const loadingDiv = document.createElement('div');
    loadingDiv.id = 'loading-overlay';
    loadingDiv.innerHTML = `
        <div style="
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: rgba(0, 0, 0, 0.5);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 9999;
        ">
            <div style="
                background: white;
                padding: 2rem;
                border-radius: 1rem;
                text-align: center;
            ">
                <div class="spinner"></div>
                <p style="margin-top: 1rem; color: var(--gray-700);">${message}</p>
            </div>
        </div>
    `;
    document.body.appendChild(loadingDiv);
}

// Hide loading spinner
function hideLoading() {
    const loadingDiv = document.getElementById('loading-overlay');
    if (loadingDiv) {
        loadingDiv.remove();
    }
}

// Show toast notification
function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `alert alert-${type}`;
    toast.style.cssText = `
        position: fixed;
        top: 2rem;
        right: 2rem;
        z-index: 10000;
        min-width: 300px;
        animation: slideIn 0.3s ease;
    `;
    
    const icon = type === 'success' ? '✅' : '❌';
    toast.innerHTML = `${icon} ${message}`;
    
    document.body.appendChild(toast);
    
    setTimeout(() => {
        toast.style.animation = 'slideOut 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// Format date
function formatDate(dateString) {
    const date = new Date(dateString);
    return date.toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

// Format tokens
function formatTokens(tokens) {
    return new Intl.NumberFormat('pt-BR').format(tokens);
}

// Animations
const style = document.createElement('style');
style.textContent = `
    @keyframes slideIn {
        from {
            transform: translateX(100%);
            opacity: 0;
        }
        to {
            transform: translateX(0);
            opacity: 1;
        }
    }
    
    @keyframes slideOut {
        from {
            transform: translateX(0);
            opacity: 1;
        }
        to {
            transform: translateX(100%);
            opacity: 0;
        }
    }
`;
document.head.appendChild(style);
