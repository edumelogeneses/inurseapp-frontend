/**
 * SOAP Generator Module
 * Gerencia a exibição, edição e exportação de notas SOAP
 */

class SOAPGenerator {
    constructor() {
        this.currentSOAP = null;
        this.selectedNIC = [];
        this.selectedNOC = [];
        this.includedSystems = [];
        this.compliance = null;
        this.requiresValidation = false;
        this.clinicallyValidated = false;
    }

    /**
     * Extrai os campos de compliance da resposta do POST /notes/
     * e renderiza o banner de disclaimer acima da nota SOAP.
     * Também exibe o checkbox "Li e validei clinicamente".
     */
    renderCompliance(response) {
        const { disclaimer, rodape_legal, ai_metadata, requer_validacao } = response || {};
        this.compliance = { disclaimer, rodape_legal, ai_metadata, requer_validacao };

        // Se o backend não informar, assume que a validação é obrigatória
        this.requiresValidation = requer_validacao !== false;

        const container = document.getElementById('soap-disclaimer');
        if (container) {
            container.innerHTML = '';
            if (typeof renderDisclaimer === 'function') {
                renderDisclaimer(container, this.compliance);
            } else {
                console.error('renderDisclaimer() não encontrada (js/ai-disclaimer.js)');
            }
        }

        this.setupValidationCheckbox();
    }

    /**
     * Configura o checkbox de validação clínica e o estado dos botões de exportação
     */
    setupValidationCheckbox() {
        const box = document.getElementById('clinical-validation');
        const checkbox = document.getElementById('clinical-validation-checkbox');
        if (!box || !checkbox) return;

        this.clinicallyValidated = false;
        checkbox.checked = false;
        box.style.display = this.requiresValidation ? 'block' : 'none';

        if (!checkbox.dataset.bound) {
            checkbox.addEventListener('change', () => {
                this.clinicallyValidated = checkbox.checked;
                this.updateExportButtons();
            });
            checkbox.dataset.bound = 'true';
        }

        this.updateExportButtons();
    }

    /**
     * Habilita/desabilita exportação conforme a validação clínica
     */
    updateExportButtons() {
        const blocked = this.requiresValidation && !this.clinicallyValidated;
        ['btn-copy-clipboard', 'btn-download-txt', 'btn-download-pdf'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) btn.disabled = blocked;
        });
    }

    /**
     * Garante que a nota foi validada clinicamente antes de salvar/exportar
     */
    ensureValidated() {
        if (this.requiresValidation && !this.clinicallyValidated) {
            showToast('Confirme "Li e validei clinicamente" antes de salvar a nota', 'warning');
            const box = document.getElementById('clinical-validation');
            if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return false;
        }
        return true;
    }

    /**
     * Carrega e exibe o resultado SOAP completo
     */
    displaySOAPResult(soapData) {
        this.currentSOAP = soapData;

        // Disclaimer de IA + validação clínica
        this.renderCompliance(soapData.compliance);
        
        // Preencher campos SOAP editáveis
        this.fillSOAPFields(soapData.soap);
        
        // Exibir sistemas não abordados
        this.displaySistemasNaoAbordados(soapData.sistemas_nao_abordados || []);
        
        // Exibir diagnósticos NANDA com NIC e NOC
        this.displayDiagnosticosNANDA(soapData.diagnosticos_nanda || []);
    }

    /**
     * Preenche os campos SOAP
     */
    fillSOAPFields(soap) {
        document.getElementById('soap-subjective').value = soap.subjetivo || '';
        document.getElementById('soap-objective').value = soap.objetivo || '';
        document.getElementById('soap-assessment').value = soap.avaliacao || '';
        document.getElementById('soap-plan').value = soap.plano || '';
    }

    /**
     * Exibe sistemas não abordados
     */
    displaySistemasNaoAbordados(sistemas) {
        const container = document.getElementById('sistemas-nao-abordados');
        
        if (sistemas.length === 0) {
            container.innerHTML = '<p class="text-center" style="color: var(--text-medium);">✅ Todos os sistemas relevantes foram abordados na consulta.</p>';
            return;
        }

        container.innerHTML = sistemas.map((sistema, index) => `
            <div class="sistema-item" data-index="${index}">
                <div class="sistema-content">
                    <h4>${sistema.sistema}</h4>
                    <p>${sistema.sugestao}</p>
                </div>
                <div class="sistema-actions">
                    <button class="btn-incluir" onclick="soapGenerator.incluirSistema(${index})">
                        Incluir
                    </button>
                    <button class="btn-ignorar" onclick="soapGenerator.ignorarSistema(${index})">
                        Ignorar
                    </button>
                </div>
            </div>
        `).join('');
    }

    /**
     * Incluir sistema não abordado no texto SOAP
     */
    incluirSistema(index) {
        const sistema = this.currentSOAP.sistemas_nao_abordados[index];
        
        // Adicionar ao campo de Avaliação
        const assessmentField = document.getElementById('soap-assessment');
        const currentText = assessmentField.value;
        const additionalText = `\n\n${sistema.sistema}: ${sistema.sugestao}`;
        assessmentField.value = currentText + additionalText;
        
        // Marcar como incluído
        this.includedSystems.push(index);
        
        // Remover da lista visualmente
        const element = document.querySelector(`.sistema-item[data-index="${index}"]`);
        if (element) {
            element.style.opacity = '0.5';
            element.style.pointerEvents = 'none';
            element.querySelector('.sistema-actions').innerHTML = '<span style="color: var(--secondary-color); font-weight: 600;">✓ Incluído</span>';
        }
        
        showToast('Sistema incluído na avaliação', 'success');
    }

    /**
     * Ignorar sistema
     */
    ignorarSistema(index) {
        const element = document.querySelector(`.sistema-item[data-index="${index}"]`);
        if (element) {
            element.style.display = 'none';
        }
        showToast('Sistema ignorado', 'info');
    }

    /**
     * Exibe diagnósticos NANDA com NIC e NOC integrados
     */
    displayDiagnosticosNANDA(diagnosticos) {
        const container = document.getElementById('diagnosticos-nanda');
        
        if (diagnosticos.length === 0) {
            container.innerHTML = '<p class="text-center" style="color: var(--text-medium);">Nenhum diagnóstico de enfermagem identificado.</p>';
            return;
        }

        container.innerHTML = diagnosticos.map((diag, diagIndex) => `
            <div class="diagnostico-item" data-diag-index="${diagIndex}">
                <div class="diagnostico-header">
                    <span class="diagnostico-codigo">${diag.codigo}</span>
                    <h3 class="diagnostico-title">${diag.diagnostico}</h3>
                </div>
                
                <div class="diagnostico-details">
                    <div class="detail-row">
                        <div class="detail-label">Relacionado a:</div>
                        <div class="detail-value">${diag.relacionado_a || 'Não especificado'}</div>
                    </div>
                    <div class="detail-row">
                        <div class="detail-label">Evidenciado por:</div>
                        <div class="detail-value">${diag.evidenciado_por || 'Não especificado'}</div>
                    </div>
                </div>

                ${this.renderNICList(diag.nic || [], diagIndex)}
                ${this.renderNOCList(diag.noc || [], diagIndex)}
            </div>
        `).join('');

        // Adicionar event listeners para checkboxes
        this.attachCheckboxListeners();
    }

    /**
     * Renderiza lista de intervenções NIC
     */
    renderNICList(nicList, diagIndex) {
        if (nicList.length === 0) {
            return '<div class="interventions-section"><p style="color: var(--text-medium); font-size: 0.875rem;">Nenhuma intervenção NIC sugerida.</p></div>';
        }

        return `
            <div class="interventions-section">
                <h4 class="section-title">🩺 Intervenções de Enfermagem (NIC)</h4>
                <div class="nic-list">
                    ${nicList.map((nic, nicIndex) => `
                        <div class="nic-item ${nic.selecionado ? 'selected' : ''}" 
                             data-diag-index="${diagIndex}" 
                             data-nic-index="${nicIndex}">
                            <div class="checkbox-wrapper">
                                <input type="checkbox" 
                                       class="checkbox nic-checkbox" 
                                       ${nic.selecionado ? 'checked' : ''}
                                       data-diag-index="${diagIndex}"
                                       data-nic-index="${nicIndex}">
                            </div>
                            <div class="item-content">
                                <span class="item-codigo">NIC ${nic.codigo}</span>
                                <div class="item-text">${nic.intervencao}</div>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    /**
     * Renderiza lista de resultados NOC
     */
    renderNOCList(nocList, diagIndex) {
        if (nocList.length === 0) {
            return '<div class="outcomes-section"><p style="color: var(--text-medium); font-size: 0.875rem;">Nenhum resultado NOC sugerido.</p></div>';
        }

        return `
            <div class="outcomes-section">
                <h4 class="section-title">🎯 Resultados Esperados (NOC)</h4>
                <div class="noc-list">
                    ${nocList.map((noc, nocIndex) => `
                        <div class="noc-item ${noc.selecionado ? 'selected' : ''}" 
                             data-diag-index="${diagIndex}" 
                             data-noc-index="${nocIndex}">
                            <div class="checkbox-wrapper">
                                <input type="checkbox" 
                                       class="checkbox noc-checkbox" 
                                       ${noc.selecionado ? 'checked' : ''}
                                       data-diag-index="${diagIndex}"
                                       data-noc-index="${nocIndex}">
                            </div>
                            <div class="item-content">
                                <span class="item-codigo">NOC ${noc.codigo}</span>
                                <div class="item-text">${noc.resultado}</div>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    /**
     * Adiciona listeners aos checkboxes
     */
    attachCheckboxListeners() {
        // NIC checkboxes
        document.querySelectorAll('.nic-checkbox').forEach(checkbox => {
            checkbox.addEventListener('change', (e) => {
                const diagIndex = parseInt(e.target.dataset.diagIndex);
                const nicIndex = parseInt(e.target.dataset.nicIndex);
                const isChecked = e.target.checked;
                
                // Atualizar estado no objeto
                this.currentSOAP.diagnosticos_nanda[diagIndex].nic[nicIndex].selecionado = isChecked;
                
                // Atualizar visual
                const nicItem = e.target.closest('.nic-item');
                if (isChecked) {
                    nicItem.classList.add('selected');
                } else {
                    nicItem.classList.remove('selected');
                }
            });
        });

        // NOC checkboxes
        document.querySelectorAll('.noc-checkbox').forEach(checkbox => {
            checkbox.addEventListener('change', (e) => {
                const diagIndex = parseInt(e.target.dataset.diagIndex);
                const nocIndex = parseInt(e.target.dataset.nocIndex);
                const isChecked = e.target.checked;
                
                // Atualizar estado no objeto
                this.currentSOAP.diagnosticos_nanda[diagIndex].noc[nocIndex].selecionado = isChecked;
                
                // Atualizar visual
                const nocItem = e.target.closest('.noc-item');
                if (isChecked) {
                    nocItem.classList.add('selected');
                } else {
                    nocItem.classList.remove('selected');
                }
            });
        });
    }

    /**
     * Monta o texto final da nota para exportação
     */
    buildFinalNote() {
        const soap = {
            subjetivo: document.getElementById('soap-subjective').value,
            objetivo: document.getElementById('soap-objective').value,
            avaliacao: document.getElementById('soap-assessment').value,
            plano: document.getElementById('soap-plan').value
        };

        let finalText = '';
        
        // SOAP
        finalText += '═══════════════════════════════════════════════════\n';
        finalText += '                    NOTA SOAP                      \n';
        finalText += '═══════════════════════════════════════════════════\n\n';
        
        finalText += '📝 SUBJETIVO\n';
        finalText += '─────────────────────────────────────────────────\n';
        finalText += soap.subjetivo + '\n\n';
        
        finalText += '🔍 OBJETIVO\n';
        finalText += '─────────────────────────────────────────────────\n';
        finalText += soap.objetivo + '\n\n';
        
        finalText += '💡 AVALIAÇÃO\n';
        finalText += '─────────────────────────────────────────────────\n';
        finalText += soap.avaliacao + '\n\n';
        
        finalText += '📋 PLANO\n';
        finalText += '─────────────────────────────────────────────────\n';
        finalText += soap.plano + '\n\n';

        // Diagnósticos NANDA selecionados
        const selectedDiagnostics = this.getSelectedDiagnostics();
        if (selectedDiagnostics.length > 0) {
            finalText += '═══════════════════════════════════════════════════\n';
            finalText += '        DIAGNÓSTICOS DE ENFERMAGEM (NANDA-I)       \n';
            finalText += '═══════════════════════════════════════════════════\n\n';

            selectedDiagnostics.forEach((diag, index) => {
                finalText += `${index + 1}. ${diag.codigo} - ${diag.diagnostico}\n`;
                if (diag.relacionado_a) {
                    finalText += `   Relacionado a: ${diag.relacionado_a}\n`;
                }
                if (diag.evidenciado_por) {
                    finalText += `   Evidenciado por: ${diag.evidenciado_por}\n`;
                }
                
                // NIC selecionadas
                const selectedNIC = diag.nic.filter(n => n.selecionado);
                if (selectedNIC.length > 0) {
                    finalText += '\n   INTERVENÇÕES (NIC):\n';
                    selectedNIC.forEach(nic => {
                        finalText += `   • ${nic.codigo} - ${nic.intervencao}\n`;
                    });
                }
                
                // NOC selecionados
                const selectedNOC = diag.noc.filter(n => n.selecionado);
                if (selectedNOC.length > 0) {
                    finalText += '\n   RESULTADOS ESPERADOS (NOC):\n';
                    selectedNOC.forEach(noc => {
                        finalText += `   • ${noc.codigo} - ${noc.resultado}\n`;
                    });
                }
                
                finalText += '\n';
            });
        }

        finalText += '═══════════════════════════════════════════════════\n';
        finalText += `Gerado em: ${new Date().toLocaleString('pt-BR')}\n`;
        finalText += 'iNurseApp - Sistema de Documentação de Enfermagem\n';
        finalText += '═══════════════════════════════════════════════════\n';

        return finalText;
    }

    /**
     * Retorna apenas os diagnósticos que têm ao menos uma NIC ou NOC selecionada
     */
    getSelectedDiagnostics() {
        if (!this.currentSOAP || !this.currentSOAP.diagnosticos_nanda) {
            return [];
        }

        return this.currentSOAP.diagnosticos_nanda.filter(diag => {
            const hasSelectedNIC = diag.nic.some(n => n.selecionado);
            const hasSelectedNOC = diag.noc.some(n => n.selecionado);
            return hasSelectedNIC || hasSelectedNOC;
        });
    }

    /**
     * Copia nota para clipboard (formato e-SUS limpo)
     */
    copyToClipboard() {
        if (!this.ensureValidated()) return;
        const finalNote = this.buildFinalNote();
        
        navigator.clipboard.writeText(finalNote).then(() => {
            showToast('✅ Nota copiada para área de transferência!', 'success');
        }).catch(err => {
            console.error('Erro ao copiar:', err);
            showToast('Erro ao copiar nota', 'error');
        });
    }

    /**
     * Download TXT
     */
    downloadTXT() {
        if (!this.ensureValidated()) return;
        const finalNote = this.buildFinalNote();
        const blob = new Blob([finalNote], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `nota-soap-${Date.now()}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        showToast('📄 Nota baixada em TXT', 'success');
    }

    /**
     * Download PDF (simples)
     */
    downloadPDF() {
        if (!this.ensureValidated()) return;
        const finalNote = this.buildFinalNote();
        
        // Criar PDF simples usando window.print com estilo customizado
        const printWindow = window.open('', '', 'width=800,height=600');
        printWindow.document.write(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>Nota SOAP - iNurseApp</title>
                <style>
                    body {
                        font-family: 'Courier New', monospace;
                        padding: 40px;
                        font-size: 12px;
                        line-height: 1.6;
                    }
                    pre {
                        white-space: pre-wrap;
                        word-wrap: break-word;
                    }
                </style>
            </head>
            <body>
                <pre>${finalNote}</pre>
            </body>
            </html>
        `);
        printWindow.document.close();
        
        setTimeout(() => {
            printWindow.print();
            printWindow.close();
        }, 250);
        
        showToast('📑 Abrindo para impressão/salvar PDF', 'info');
    }

    /**
     * Reset para nova nota
     */
    reset() {
        this.currentSOAP = null;
        this.selectedNIC = [];
        this.selectedNOC = [];
        this.includedSystems = [];
        this.compliance = null;
        this.requiresValidation = false;
        this.clinicallyValidated = false;

        const disclaimer = document.getElementById('soap-disclaimer');
        if (disclaimer) disclaimer.innerHTML = '';
        const checkbox = document.getElementById('clinical-validation-checkbox');
        if (checkbox) checkbox.checked = false;
    }
}

// Instância global
const soapGenerator = new SOAPGenerator();
window.soapGenerator = soapGenerator;
