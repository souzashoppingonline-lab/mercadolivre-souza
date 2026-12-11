-- v158 — Provas: data de início do controle (pedido do usuário 11/12/2026: "estou zerando os abertos e vou começar de hoje
-- em diante as verificações"). Indicadores da Visão geral/Prejuízos, a lista de reclamações sem prova, as Pendências e a
-- criação automática de ocorrências só consideram reclamações a partir desta data. Histórico continua guardado (Relatórios,
-- Finalizados, Excel). Mudável em Provas → Configurações. Ver .claude/devolucao-provas.md.
INSERT INTO app_config (key, value) VALUES ('provas_inicio_controle', '2026-12-11') ON CONFLICT (key) DO NOTHING;
