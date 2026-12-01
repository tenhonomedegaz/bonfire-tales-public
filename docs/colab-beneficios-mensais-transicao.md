# Política de Transição — Benefícios Mensais de Colaboradores

Este documento define a estratégia de inicialização dos colaboradores com assinatura vigente antes da entrada em produção da política de **usos gratuitos mensais** (em substituição à concessão acumulativa de tokens na reserva).

> **Status:** Proposta para aprovação antes da implantação em produção. Nenhuma alteração em produção deve ser aplicada sem execução prévia em `--dry-run` e aprovação explícita.

---

## 1. Princípios

1. **Preservação integral das reservas existentes:** Nenhum saldo atual de `tokenXpBoost`, `tokenMission` ou `tokenSuperboost` é zerado, convertido, expirado ou migrado.
2. **Sem suposição otimista sem evidência:** Como o modelo anterior creditava todos os tokens do plano na reserva no momento do pagamento (`claimed = true`) sem registrar em qual mês cada token foi gasto, não existe evidência no banco para presumir que o benefício gratuito do ciclo atual esteja pendente ou já tenha sido consumido.
3. **Prevenção de concessões duplicadas:** Evitar conceder usos gratuitos mensais por cima de períodos que já tiveram seus tokens integralmente creditados na reserva pelo modelo antigo.
4. **Sem notificações retroativas:** Colaboradores já ativos antes do deploy recebem preenchimento silencioso dos marcadores de controle (`colabLastNotifiedTxId`, `colabLastNotifiedCycleAt`) para não receberem DM falsa de "Primeira ativação".
5. **Preservação da staff:** `GrantAdminModerationMonthlyTokensJob` e o fluxo vitalício de Administração/Moderação permanecem inalterados.

---

## 2. Identificação do Ciclo a partir das Transações

Para cada `Member` com transação `colaborador-*` ativa (`status = 1`, `expirationDate >= hoje`):

- **Âncora (`monthlyCycleAnchorAt`):** `paymentDate` da transação mais antiga do bloco contínuo ativo.
- **Expiração efetiva:** maior `expirationDate` entre as transações ativas do membro.
- **Cálculo do ciclo vigente:** avança mês a mês a partir da âncora no fuso `America/Sao_Paulo` (com clamp para o último dia do mês em meses curtos/bissextos, preservando o dia-âncora original sem deslocamento progressivo).

---

## 3. Política Proposta para Assinaturas Legadas (`claimed = true`)

### Caso A — Transação ativa ainda não resgatada (`claimed = false`)
- O colaborador ainda não recebeu tokens na reserva por essa transação.
- O script de transição **pula** esse registro; na primeira execução normal do `SyncMemberColabCycleUseCase` (`ValidadeMembersJob` ou `/colab-liberar`), a transação é marcada como `claimed = true` sem adicionar tokens à reserva e o ciclo inicia normalmente com `monthlyBoostUsed = false` e `monthlyMissionUsed = false`.

### Caso B — Transação ativa já resgatada no modelo antigo (`claimed = true`)
O colaborador já recebeu `1`, `3`, `6` ou `12` tokens na reserva referentes ao período contratado.

Existem dois modos suportados em [`InitializeLegacyColabCyclesUseCase`](../src/modules/members/useCases/InitializeLegacyColabCyclesUseCase.ts):

1. **`conservative_until_renewal` (Padrão recomendado):**
   - Mantém todos os tokens já creditados na reserva intactos.
   - Define `monthlyBoostUsed = true` (se elegível ao plano) e `monthlyMissionUsed = true` (se elegível ao plano).
   - Define `monthlyCycleAnchorAt = cycleAnchor`, `colabLastNotifiedTxId = latestTx.id`, `colabLastNotifiedCycleAt = cycleStart`.
   - Define `monthlyResetAt = effectiveExpiration`: assim, os meses já pagos e já creditados antecipadamente na reserva continuam sendo atendidos pelos tokens já recebidos, **sem liberar usos gratuitos extras** até a próxima renovação/nova transação.
   - Quando o colaborador renovar (nova transação com novo `id` após a implantação), `SyncMemberColabCycleUseCase` entra normalmente no fluxo de usos gratuitos mensais.

2. **`conservative_current_cycle_only` (Alternativa opcional):**
   - Marca apenas o ciclo vigente como utilizado (`monthlyBoostUsed = true`, `monthlyMissionUsed = true`), mas define `monthlyResetAt = schedule.nextResetAt`.
   - No próximo aniversário mensal de planos `3m`/`6m`/`12m` legados, o job liberaria usos gratuitos mensais além dos tokens já recebidos na reserva no ato da compra. **Não recomendado** por gerar benefício duplo nos ciclos restantes de planos plurimensais legados.

---

## 4. Procedimento de Implantação Recomendado

1. Aplicar a alteração de schema do Prisma (`monthlyBoostUsed`, `monthlyMissionUsed`, `monthlyResetAt`, `monthlyCycleAnchorAt`, `colabLastNotifiedTxId`, `colabLastNotifiedCycleAt`) no banco.
2. Executar o script de transição em modo **dry-run** (somente leitura) para revisão da lista de membros e datas calculadas:
   ```bash
   npx ts-node -r tsconfig-paths/register scripts/init-colab-monthly-transition.ts
   ```
3. Após aprovação da prévia, executar a inicialização antes de religar o bot (ou antes do próximo ciclo do `ValidadeMembersJob`):
   ```bash
   npx ts-node -r tsconfig-paths/register scripts/init-colab-monthly-transition.ts --apply
   ```
4. **Atenção ao projeto irmão (`bonfire-site-main`):** O webhook Asaas e a conciliação em `bonfire-site-main/home/views.py` (`_ASAAS_PRODUCT_GRANTS`) ainda contêm o mapeamento antigo que incrementa `tokenMission` / `tokenXpBoost` em `discord_subscribers` para planos `colaborador-*`. Antes de ativar compras pelo site com a nova regra em produção, alinhar `_ASAAS_PRODUCT_GRANTS` no site para não creditar tokens acumulativos em compras de colaboração.
