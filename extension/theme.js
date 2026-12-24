// Aplica o tema antes do primeiro desenho, para a tela não piscar. O valor de verdade mora nas configurações.
try { document.documentElement.dataset.theme = localStorage.getItem("central-ia.tema") || "system"; } catch { /* sem cópia do tema, vale o do sistema */ }
