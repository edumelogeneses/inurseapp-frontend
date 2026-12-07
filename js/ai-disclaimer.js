/**
 * AI Disclaimer Component — iNurseApp
 * ====================================
 * Renderiza banners de disclaimer em toda saída de IA.
 * Integra com as respostas da API que incluem o campo `disclaimer`
 * e `ai_metadata` gerados por app.core.disclaimers.
 *
 * Carregado via <script src="js/ai-disclaimer.js"> (script clássico, sem módulos).
 * As funções ficam disponíveis globalmente e em window.AIDisclaimer.
 *
 * Uso:
 *   // Automático a partir da resposta da API:
 *   renderDisclaimer(containerElement, apiResponse);
 *
 *   // Manual com tipo específico:
 *   renderDisclaimerBanner(containerElement, 'soap');
 */

// ---------------------------------------------------------------------------
// Disclaimers client-side (espelho do backend para renderização offline)
// ---------------------------------------------------------------------------
const DISCLAIMERS = {
  transcricao: {
    icon: '🎙️',
    titulo: 'Transcrição por IA',
    texto: 'Transcrição gerada por inteligência artificial. Revise o texto antes de utilizá-lo em documentação clínica.',
    cor: '#f59e0b', // amber
  },
  soap: {
    icon: '📋',
    titulo: 'Estruturação SOAP por IA',
    texto: 'Esta é uma SUGESTÃO gerada por IA que requer validação profissional obrigatória. O enfermeiro é o responsável técnico pela evolução (Cofen 564/2017).',
    cor: '#ef4444', // red — mais crítico
  },
  cipe: {
    icon: '🏷️',
    titulo: 'Sugestões CIPE® por IA',
    texto: 'Os diagnósticos, intervenções e resultados são SUGESTÕES e não substituem o julgamento clínico do enfermeiro.',
    cor: '#f59e0b',
  },
  escalas: {
    icon: '📊',
    titulo: 'Escalas calculadas por IA',
    texto: 'Escores são ESTIMATIVAS baseadas nos dados extraídos do texto. Confirme os dados de entrada e recalcule se necessário.',
    cor: '#f59e0b',
  },
  complemento: {
    icon: '✏️',
    titulo: 'Complemento por IA',
    texto: 'Texto complementar gerado por IA. Requer revisão profissional antes de utilizar.',
    cor: '#f59e0b',
  },
};

const LEGAL_FOOTER_TEXT =
  'Conforme LGPD Art. 20, você tem direito a solicitar revisão de decisões tomadas com base em tratamento automatizado. Contato DPO: dpo@inurseapp.com';

// ---------------------------------------------------------------------------
// Criação de elementos
// ---------------------------------------------------------------------------

/**
 * Cria o banner de disclaimer HTML.
 * @param {string} tipo - Chave do tipo: transcricao|soap|cipe|escalas|complemento
 * @param {object} [aiMetadata] - Metadados opcionais da API (modelo, operador)
 * @returns {HTMLElement}
 */
function createDisclaimerBanner(tipo, aiMetadata = null) {
  const config = DISCLAIMERS[tipo];
  if (!config) {
    console.warn(`[ai-disclaimer] Tipo desconhecido: ${tipo}`);
    return createGenericBanner();
  }

  const banner = document.createElement('div');
  banner.className = 'ai-disclaimer-banner';
  banner.setAttribute('role', 'alert');
  banner.setAttribute('aria-live', 'polite');
  banner.style.cssText = `
    border-left: 4px solid ${config.cor};
    background: ${config.cor}10;
    border-radius: 8px;
    padding: 12px 16px;
    margin: 12px 0;
    font-size: 13px;
    line-height: 1.5;
  `;

  // Header com ícone e título
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:600;';
  header.textContent = `${config.icon} ${config.titulo}`;
  banner.appendChild(header);

  // Texto do disclaimer
  const texto = document.createElement('p');
  texto.style.cssText = 'margin:0 0 8px 0;color:#374151;';
  texto.textContent = config.texto;
  banner.appendChild(texto);

  // Metadados de transparência (colapsável)
  if (aiMetadata) {
    const details = document.createElement('details');
    details.style.cssText = 'font-size:12px;color:#6b7280;margin-top:4px;';

    const summary = document.createElement('summary');
    summary.style.cssText = 'cursor:pointer;user-select:none;';
    summary.textContent = 'Detalhes do processamento';
    details.appendChild(summary);

    const metaList = document.createElement('ul');
    metaList.style.cssText = 'margin:6px 0 0 0;padding-left:20px;';

    const items = [
      aiMetadata.modelo && `Modelo: ${aiMetadata.modelo}`,
      aiMetadata.operador && `Operador: ${aiMetadata.operador}`,
      aiMetadata.dados_desidentificados !== undefined &&
        `Dados desidentificados: ${aiMetadata.dados_desidentificados ? 'Sim' : 'Não'}`,
      'Revisão humana obrigatória: Sim',
    ].filter(Boolean);

    items.forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      metaList.appendChild(li);
    });

    details.appendChild(metaList);
    banner.appendChild(details);
  }

  return banner;
}

/**
 * Cria banner genérico para tipos não mapeados.
 */
function createGenericBanner() {
  const banner = document.createElement('div');
  banner.className = 'ai-disclaimer-banner ai-disclaimer-generic';
  banner.setAttribute('role', 'alert');
  banner.style.cssText = `
    border-left: 4px solid #6b7280;
    background: #f9fafb;
    border-radius: 8px;
    padding: 12px 16px;
    margin: 12px 0;
    font-size: 13px;
  `;
  banner.innerHTML = `
    <div style="font-weight:600;margin-bottom:4px;">⚠️ Conteúdo gerado por IA</div>
    <p style="margin:0;color:#374151;">Esta é uma sugestão que requer validação pelo profissional de saúde responsável.</p>
  `;
  return banner;
}

/**
 * Cria rodapé legal (LGPD Art. 20).
 */
function createLegalFooter() {
  const footer = document.createElement('div');
  footer.className = 'ai-disclaimer-footer';
  footer.style.cssText = `
    font-size: 11px;
    color: #9ca3af;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid #e5e7eb;
  `;
  footer.textContent = `📋 ${LEGAL_FOOTER_TEXT}`;
  return footer;
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

/**
 * Renderiza disclaimer a partir de uma resposta da API (com campos
 * `disclaimer`, `ai_metadata`, `rodape_legal`).
 *
 * @param {HTMLElement} container - Elemento pai onde inserir o banner
 * @param {object} apiResponse - Resposta JSON da API contendo campos de disclaimer
 * @param {'prepend'|'append'} position - Onde inserir no container
 */
function renderDisclaimer(container, apiResponse, position = 'prepend') {
  if (!apiResponse || !container) return;

  const tipo = apiResponse.ai_metadata?.tipo_saida;
  const banner = createDisclaimerBanner(tipo, apiResponse.ai_metadata);

  if (position === 'prepend') {
    container.insertBefore(banner, container.firstChild);
  } else {
    container.appendChild(banner);
  }

  // Rodapé legal
  if (apiResponse.rodape_legal) {
    container.appendChild(createLegalFooter());
  }
}

/**
 * Renderiza banner de disclaimer manualmente por tipo.
 *
 * @param {HTMLElement} container
 * @param {string} tipo - transcricao|soap|cipe|escalas|complemento
 * @param {boolean} includeFooter - Incluir rodapé LGPD Art. 20
 */
function renderDisclaimerBanner(container, tipo, includeFooter = true) {
  if (!container) return;

  const banner = createDisclaimerBanner(tipo);
  container.insertBefore(banner, container.firstChild);

  if (includeFooter) {
    container.appendChild(createLegalFooter());
  }
}

/**
 * Adiciona checkbox de confirmação "Li e validei" antes de salvar.
 *
 * @param {HTMLElement} container
 * @param {function} onConfirm - Callback quando marcado
 * @param {function} onRevoke - Callback quando desmarcado
 * @returns {HTMLElement} O elemento do checkbox
 */
function renderValidationCheckbox(container, onConfirm, onRevoke) {
  const wrapper = document.createElement('div');
  wrapper.className = 'ai-validation-checkbox';
  wrapper.style.cssText = `
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 12px 16px;
    margin: 12px 0;
    background: #fef3c7;
    border: 1px solid #f59e0b;
    border-radius: 8px;
    font-size: 13px;
  `;

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.id = `ai-validation-${Date.now()}`;
  checkbox.style.cssText = 'margin-top:2px;cursor:pointer;accent-color:#0f766e;';

  const label = document.createElement('label');
  label.htmlFor = checkbox.id;
  label.style.cssText = 'cursor:pointer;color:#92400e;line-height:1.4;';
  label.textContent =
    'Declaro que revisei o conteúdo gerado por IA, validei as informações clínicas e assumo responsabilidade profissional pela sua utilização.';

  checkbox.addEventListener('change', (e) => {
    if (e.target.checked) {
      wrapper.style.background = '#d1fae5';
      wrapper.style.borderColor = '#059669';
      label.style.color = '#065f46';
      onConfirm?.();
    } else {
      wrapper.style.background = '#fef3c7';
      wrapper.style.borderColor = '#f59e0b';
      label.style.color = '#92400e';
      onRevoke?.();
    }
  });

  wrapper.appendChild(checkbox);
  wrapper.appendChild(label);
  container.appendChild(wrapper);

  return wrapper;
}

// Export para uso não-module (script tag)
if (typeof window !== 'undefined') {
  window.AIDisclaimer = { renderDisclaimer, renderDisclaimerBanner, renderValidationCheckbox };
}
