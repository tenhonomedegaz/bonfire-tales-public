# Pendencias consolidadas - Bonfire Tales

Atualizado em 09/11/2026. Indice de trabalho manual do site e VTT.
Consolidado a partir dos relatos, Git, testes e consultas pontuais registradas;
nao representa nova auditoria integral da producao nem ausencia de outros bugs.

## Como usar

- **[x] Implementado**: existe codigo ou dado aplicado; o aceite indicado pode continuar aberto.
- **[ ] Pendente**: exige desenvolvimento, publicacao de dado, configuracao ou evidencia.
- **[~] Parcial / a revalidar**: existe entrega anterior ou relato sem reproducao atual.
- Nao refazer uma entrega apenas porque um documento antigo dizia "local".
- Ao pedir ajuda em um chat sem acesso ao repo, enviar este arquivo, o documento
  de contexto e apenas os arquivos/testes indicados para o ID escolhido.
- Corrigir formato em Markdown, conteudo no banco/tags e capacidades no motor
  generico. Nao criar regras por nome de classe/talento/personagem.
- Antes de alterar producao: identificar ambiente, titular, IDs, revisao,
  previa e idempotencia. Nao subir fixtures completas para corrigir um campo.
- Commit nao e deploy; teste local nao e aceite real. Nao repetir creditos,
  resgates ou entregas ja aplicadas.

## Situacao de entrega

| Marco | Estado comprovado | O que falta |
| --- | --- | --- |
| Criador e Cacador | Codigo em `18dd4b0`, `3287317`, `d0b492d`; atualizacoes posteriores informadas pelo PO | QA dirigido nos casos abaixo; nao implementar tudo novamente |
| Central de gestao e historias | Codigo em `b9920a3`; update informado; estatico do portal compativel e rota de historias responde | Configurar cargos e aceitar fluxos com contas reais; nao presumir todas as migrations apenas por essas consultas |
| Segredos revisados | Descricao publicada pela API em 09/11; 31 opcoes antigas arquivadas e relidas | Aceite visual e eventuais lacunas mecanicas |
| Pagamento Duque sem resgate | Identidade do bot corrigida; job normal resgatou uma vez e creditou 1 missao + 1 boost | Caso individual resolvido; cargo Discord nao conferido diretamente |
| Prevencao de divergencia bot/site | Incluida neste lote, 28 testes isolados passaram | Update informado pelo PO; sem migration ou alteracao de env |
| Copia publica | Marco atualizado a partir de 683a89f, com exclusoes de privacidade | Nao acompanha a dev automaticamente; fixtures e recibos continuam privados |

## P0 - Cacador e charbuilder

| ID / estado | Pendencia real | Como resolver manualmente / arquivos iniciais |
| --- | --- | --- |
| C01 [~] | Consolidacao de revisoes e adaptadores ainda exige aceite, sem destruir fichas antigas | Conferir catalogo consumido no criador, laboratorio e ficha; corrigir resolvedor compartilhado. `home/class_publication.py`, `home/class_catalog_api.py`, `home/pathbuilder.py`, `home/versioned_options.py`; plano `docs/architecture/class_catalog_unification.md`. Preservar pins e snapshots selados. |
| C02 [x]/[ ] | Segredos novos publicados; aceite visual e tagging ainda abertos | Conferir descricao da habilidade 1020 na pagina/builder. Revisao publicada: `3b1bc1d6dac963e41a33933f0a18802467bde003506ec9a1d0e1e2beb462da27`. 30 comuns + oito exclusivos conferidos com World Anvil; 31 antigos arquivados, nao excluidos. Nao reaplicar lote. `docs/qa/20261109-post-deploy-api.md`, `docs/qa/20261109-c02-secret-reference.md`. |
| C03 [x]/[ ] | Especializacao em Percepcao corrigida; confirmar caso real | Exercitar Elfo Lunareth Cacador com proficiencia por tags. `home/hunter_expertise.py`, `home/picks.py`, `home/test_skill_expertise_origins.py`; diagnostico `docs/qa/20261108-c03-perception-expertise.md`. |
| C04 [x]/[ ] | Requisitos raciais corrigidos; falta aceite integrado das pools independentes | Reproduzir oferta e confirmacao; racial nao consome ASI de classe. `home/racial_prerequisites.py`, `home/test_racial_prerequisites.py`; nao usar nivel total onde requisito pede classe. |
| C05 [x]/[ ] | Elegibilidade de manobras corrigida; revisar escolhas antigas somente com evidencia | Conferir Guerreiro 3/Cacador 16 contra requisitos de Guerreiro 5/9/13. `home/picks.py`, `home/test_option_level_prerequisites.py`. Nao retirar automaticamente escolhas salvas. |
| C06 [x]/[ ] | Multiclasse passa a oferecer escolhas no mesmo lote; aceite real pendente | Conferir nova classe N1 antes de confirmar, nivel total versus nivel de classe e reabertura. `home/pathbuilder.py`, `home/views.py`, `home/test_levelup_multiclass_flow.py`. |
| C07 [x]/[~] | Markdown/seletores principais refeitos; subescolhas internas ainda usam controles antigos | Validar legibilidade e bloqueios; depois adaptar subescolhas ao componente compartilhado sem mudar payload. `home/static/js/subir_nivel.js`, CSS e template `subir_nivel`, `home/test_levelup_presentation.py`. |
| C08 [x]/[ ] | ASI com +/- implementado; aceite mobile/real pendente | Conferir +2 ou +1/+1, desfazer e tetos atuais. Mesmos arquivos de C07 e `home/test_levelup_attribute_allocation.py`. Nao alterar regra mecanica por ser ajuste visual. |
| C09 [x]/[ ] | Tracos da linhagem separados de Lore; aceite real pendente | Conferir Lunareth com Sinal Lunar, Bruma Serenante e Sopro Selenico. `home/views.py`, `home/static/js/criador.js`, `criacao_ficha.html`, `home/test_creator_lineage_traits.py`. |
| C10 [x]/[ ] | Referencia de Visao Verdadeira aplicada no catalogo vivo em producao | Traco 2111: somente descricao aponta agora a regra/sentido `truesight`, sem alterar tags/regras; releitura confirmou. Revisoes de origem congeladas ainda precisam de nova revisao generica, sem editar snapshot selado. `home/test_racial_sense_reference.py`, `home/versioned_origins.py`; registro `docs/qa/20261109-dev-production-sync.md`. |
| C11 [~] | Relatos de falha de confirmacao fora do caso demonstrado | Solicitar URL, horario e codigo/traceback do erro; reproduzir lote minimo e rollback. `home/views.py`, `home/pathbuilder.py`. Nao atribuir todo 500 ao Cacador. |
| C12 [~] | Instinto de Sobrevivencia exige linhagem humana no dado atual | Oferta para personagem elegivel passou. Traco 2185, `home/test_human_survival_instinct.py`. Ampliar para essencia depende de decisao de regra; nao tratar automaticamente como bug de filtro. |
| C13 [ ] | Sinal Tubatio ausente, intencao editorial nao confirmada | Obter referencia/decisao do PO antes de restaurar. Depois cadastrar por dados/tags, sem regra especial no Python. |
| C14 [~] | Falha Cacador secundario 4->5 aparentemente resolvida segundo relator de QA | Registrar aceite do caso real; investigar somente nova falha com evidencia. `docs/qa/20261108-hunter-post-deploy.md`, `home/test_pathbuilder_revisions.py`. Nao extrapolar para aceite de toda a classe. |
| C15 [ ] | HTTP500 historico sem traceback original | URL 2934 retornou 404 na consulta posterior, sem causa comprovada. Aguardar novo caso/log, nao inferir exclusao nem declarar resolvido. Mesmo documento de C14. |
| C16 [x]/[ ] | Cacador voltou ao seletor primario | Codigo entregue; conferir nova criacao com revisao publicada. `docs/qa/20261108-hunter-source-investigation.md`, `home/views.py`, `home/pathbuilder.py`. |
| C17 [x]/[ ] | Laboratorio deixou de reintroduzir catalogo antigo | Codigo entregue; aceitar classe inicial nao versionada + Cacador secundario, revisao unica e atributo permanente. `home/pathbuilder.py`, `home/test_pathbuilder_revisions.py`. |
| C18 [x]/[ ] | Preparacoes do laboratorio usam revisao fixada | Codigo entregue; aceitar Linha Mestra, exclusivos e escolhas por proficiencia/nivel. `home/pathbuilder_preparations.py`, `docs/qa/20261108-builder-c18-preparation.md`. |
| C19 [x]/[ ] | Manifestacao elemental nas quatro racas corrigida | Codigo entregue; reproduzir troca base/essencia e catalogo sem retrato proprio. `home/views.py`, `raca_detail.html`, `raca_detail_content.html`, `home/test_race_element_options.py`. |
| C20 [x]/[ ] | Requisitos de Alento/Descendencia corrigidos | Aceitar caso draconico N5, alternativas/negacao e reabertura. `home/racial_prerequisites.py`, `home/test_draconic_racial_prerequisites.py`. Sem excecao por nome de talento. |
| C21 [x]/[ ] | Materializacao de magias inatas corrigida; falta aceite da personagem de QA | Asas Imperfeitas/Alento de Vento deve conceder Queda Suave 1/descanso longo, sem slot. `home/test_talent_innate_materialization.py`, `home/pathbuilder_spells.py`. Usar sincronizacao existente, sem novo credito nem migracao em massa. |
| C22 [ ] | Regularizar idiomas comprovados da personagem de QA | Staff deve conferir origem de Infernal/Celestial/Elfico e usar fluxo de treino legado de custo zero. `home/gestao/training.py`, `home/market_services.py`; nao conceder sem evidencia. |
| C23 [x]/[ ] | Mente Velada corrigida no catalogo vivo em producao | Traco 2081: requisito Elfo, Nivel 1+, permitindo essencia, aplicado por edicao inline administrativa e relido; demais campos intactos. Catalogo racial vivo inteiro agora coincide com o fixture. Falta publicacao generica de origens para builds com snapshot congelado; nao afirmar correcao dessas fichas nem alterar pins. `home/content_packages/elf_base_talent_requirement_20261109.json`, `home/versioned_origins.py`; registro `docs/qa/20261109-dev-production-sync.md`. |

## P0 - Importacao, historico e recompensas

| ID / estado | Pendencia real | Como resolver manualmente / arquivos iniciais |
| --- | --- | --- |
| H01 [x]/[ ] | Importado agora pode iniciar configuracao do zero sem falso level-up 1->1 | Em `b9920a3`; aceitar shell importado e preservacao de aventuras/economia/ledger. `home/character_history.py`, `home/test_imported_initial_configuration.py`, `home/views.py`, parcial `_ficha_banner.html`. |
| H02 [ ] | Historico mostra 0 PO | Separar valor comprovadamente recebido, previsto e devido antes de recalcular; nao pagar duas vezes. `home/character_log_import.py`, `home/character_log_review.py`, renderizacao do historico e engine. |
| H03 [ ] | Datas conhecidas aparecem como legado | Preservar data da origem, sem confundir inicio/fim/resgate. `home/character_log_workbook.py`, import/review e template da ficha. |
| H04 [ ] | Resgate de MM aparece como mestre legado/missao comum | Corrigir classificacao por origem/recibo, sem novo debito. `home/character_log_workbook.py`, `home/character_log_review.py`, `home/master_market.py`. |
| H05 [ ] | Mestre/Fogueira nao aparecem em missao reconhecida | Resolver identidade por vinculo persistente, inclusive sem conta no site. `home/master_roster.py`, `home/character_log_review.py`, template do historico. |
| H06 [ ] | Total declarado diverge do conciliado | Mostrar motivo por entrada e pendencias, sem ajustar saldo para "bater". `home/character_log_import.py`, `home/character_log_matching.py`. |
| H07 [~] | Busca/vinculacao e cadastro de missao faltante exigem fechamento do fluxo | Completar nome/ID/mestre, evidencia e preview; vincular personagem e missao nos dois sentidos com recibo idempotente. `home/character_log_review.py`, `home/character_log_review_views.py`, `home/master_mission_review.py`. |

Logs revisados pela staff comprovam participacao. Missao reconhecida pode
conciliar; entrada sem missao/classificacao fica pendente. Priorizar aventuras
do bot; conferir boosts, tempo e arredondamento autorizado. Nao inventar
missao nem subir nivel automaticamente. Dragonforce/Andromeda ja aplicados:
nao repetir missao, moedas ou aventuras.

## P1 - Mestres e portfolio

| ID / estado | Pendencia real | Como resolver manualmente / arquivos iniciais |
| --- | --- | --- |
| M01 [ ] | Separar mestres ativos dos historicos | Filtro/estado de atividade mantendo numero, creditos e portfolio antigo. `home/master_roster.py`, `home/master_portfolio.py`. Nao apagar mestres que sairam. |
| M02 [~] | Apresentacao salva dificil de encontrar | Central ja recebeu links; conferir editar/ver e reaproveitar texto salvo, sem duplicar apresentacao. `home/master_hub.py`, `home/master_portfolio.py`, `master_dashboard.html`. |
| M03 [~] | Galeria: estado de revisao/publicacao pouco claro | Fila editorial ja integrada; aceitar envio->devolucao->reenvio->aprovacao->vitrine. `home/gestao/editorial_views.py`, `home/master_portfolio.py`, templates da galeria. |
| M04 [ ] | Foto e aparencia propria do mestre | Criar/usar retrato de portfolio distinto do avatar da conta, com fallback e autorizacao do dono. `home/master_portfolio.py`, modelos e templates pertinentes; migration somente se faltar campo persistente. |
| M05 [ ] | Mesa de Texto indevida e outros extras importados | Auditar fonte, F49 e registro substituto; invalidar com rastro, nao apagar historia/saldo arbitrariamente. `home/master_legacy.py`, `home/master_mission_archive.py`. |
| M06 [~] | Duplicatas por grafia e datas com significados diferentes | Comparar mestre, titulo normalizado e evidencia de mesmo evento; preservar IDs/origens. `home/master_mission_archive.py`, `home/master_mission_review.py`, `home/master_portfolio.py`. Nao unir so por nome. |
| M07 [ ] | Aventuras ausentes apesar de registro | Priorizar bot/recibo. Em legado privado usar centena apenas quando regra/evidencia permitir. Boost dobra base, nao rank; teto de rank dedicado continua independente. Mesmos arquivos de M06 e `home/master_tables.py`. |
| M08 [~] | Paginacao/navegacao pouco intuitiva | Revalidar correcoes anteriores, usar anterior/numeros/proxima, preservar filtros e foco. Templates do diretorio/portfolio, `home/master_portfolio.py`. |
| M09 [x]/[ ] | Vinculo automatico Discord->Fogueira->mestre entregue | Aceitar conta nova e login de conta antiga, preservando suspensao. `home/master_legacy.py`, `home/signals.py`, OAuth em `home/views.py`. Nunca "if Kitsu". |

## P1 - Central de gestao e autorizacao

Base adaptada de Meagea/portal_bonfire para Django/PostgreSQL, em `b9920a3`.
Nao reiniciar outro painel generico: completar tarefas reais sobre essa base.
Plano detalhado: `docs/planos/20261106-central-gestao.md`.
Inventarios: `docs/planos/20261106-auditoria-admin.md` e
`docs/planos/20261106-admin-inventario.md`.

| ID / estado | Pendencia real | Como resolver manualmente / arquivos iniciais |
| --- | --- | --- |
| A01 [~] | Demais dominios ainda nao possuem tarefas completas no portal | Selecionar um servico do inventario por vez, ligar preview/confirmacao ao servico existente e registrar resultado. `home/gestao/workflows.py`, `requests.py`, `policy.py`. Concluir ticket generico nao deve simular alteracao de ficha/saldo. |
| A02 [x]/[ ] | Editor de cargos entregue; configurar e remover dependencias residuais de is_staff | Em `/gestao/cargos/`, admin atribui seis cargos e 17 capacidades com previa/recibo; nenhuma promocao automatica. `home/gestao/role_policy.py`, `roles.py`, `policy.py`. Migrar verificacoes restantes para capacidades explicitas; manter is_superuser como administrador. |
| A03 [~] | Demais operacoes de cosmeticos e aceite administrativo | Preservar concessao/gerenciamento. Revogacao foi dispensada pelo PO nesta sequencia. `home/gestao/services.py`, `home/cosmetic_entitlements.py`; nao retirar direitos por essa decisao. |
| A04 [x]/[ ] | Treino legado de custo zero entregue | Aceitar Pessoas->personagem->Regularizar treino com evidencia, responsavel, preview e recibo. `home/gestao/training.py`, `training_views.py`, `home/market_services.py`. Treino novo continua pago. |
| A05 [ ] | Formulario completo de novos mestres | Conferir perguntas aprovadas e dados persistidos em `home/master_application.py` e templates. Manter inscricoes fechadas ate autorizacao explicita. F75 vazia nao e erro a preencher por suposicao. |
| A06 [x]/[ ] | Link ficha publica->completa entregue | Aceitar dono/equipe na mesma guia e visitante sem link, sem alterar publicidade. `home/templates/home/pages/ficha_publica.html`, `home/test_public_character_sheet.py`. |
| A07 [x]/[ ] | Shell, seis filas e atendimento entregues; homologacao operacional aberta | Testar busca, responsabilidade, comentarios, devolucao/reenvio, fechamento/reabertura e permissoes. `home/gestao/request_views.py`, `requests.py`, CSS/JS do portal. Sem Flask/login/banco paralelos. |
| A08 [x]/[ ] | Correcao de dados/textos da ficha entregue | Aceitar 13 campos permitidos com antes/depois privado e versao. `home/gestao/character_profile.py`, `character_profile_views.py`. Nao ampliar para mecanicas/saldo pela mesma rota. |
| A09 [x]/[ ] | Filas editoriais integradas; aceite pendente | Conferir cronicas, trabalhos, anuncios e historias nas fontes originais. `home/gestao/editorial_views.py`, `home/master_portfolio.py`. Sem copiar conteudo para tickets, sem autoaprovacao. |
| A10 [x]/[ ] | Central de mestres no portal entregue | Aceitar apresentacoes/Fogueira, anuncios e autorizacao com permissoes; pagos continuam demonstrativos. `home/master_hub.py`, `home/master_participation.py`. Teste antigo espera link `aba=mestre` que diretorio atual nao gera: revisar contrato antes de mudar codigo. |
| A11 [x]/[ ] | Historias e devolutivas entregues; tarefa do Loremaster configurada em producao | Em 09/11 adicionada apenas home.review_portal_historia ao cargo Loremaster pelo editor, com previa assinada/recibo e releitura; sem promover usuarios nem retirar capacidades. Falta aceite envio->aviso->ajustes->reenvio->aprovacao e privacidade em contas reais. `home/character_stories.py`, `home/gestao/story_views.py`. Avisos no site, nao Discord/email; nao presumir aprovacoes antigas do Discord. |

## P1/P2 - Comunidade, conteudo e integracoes

| ID / estado | Pendencia real | Como resolver manualmente / arquivos iniciais |
| --- | --- | --- |
| U01 [ ] | Botoes da toolbar do mural nao respondem | Reproduzir na pagina integrada, conferir inicializacao/eventos e reutilizar editor Markdown. `home/static/js/profile-wall.js` e parcial do mural. |
| U02 [ ] | Insercao de imagem ruim/cortada no celular | Corrigir modal/viewport/teclado, preservar selecao e texto ao fechar; nao duplicar editor. Arquivos de U01 e CSS compartilhado. |
| U03 [ ] | Clipboard/upload, WebP e armazenamento externo | Definir limites de tamanho/pixels, verificacao real do arquivo, conversao, autorizacao, URLs e limpeza. Escolher storage depois; Drive nao e CDN presumida. Nao aceitar upload executavel/SVG arbitrario. |
| U04 [~] | Paginacao de jogadores conserva scroll no fim | Reproduzir estado atual; mover foco/scroll ao inicio dos resultados apos troca, preservando filtros. Template/listagem e JS correspondente. |
| U05 [~] | Cosméticos inconsistentes e lentidao residual do perfil | Medir carga, montar preview sob demanda e reutilizar contratos/asset entre loja, perfil, ficha e preview. `home/cosmetics.py`, `cosmetic_entitlements.py`, JS/CSS de aparencia. Nao refazer artes aprovadas sem necessidade. |
| U06 [~] | Header desalinhado intermitente em 1920x1080 | Reproduzir zoom/menu/resolucao e identificar regra conflitante no header/base compartilhados, sem patch por pagina. |
| D01 [ ] | Aceite pagina de classe versus progressao real | Conferir matriz de classe/subclasse, ASI, recursos, tags e revisao consumida. Corrigir dados antes do motor; reaproveitar testes focados existentes. |
| D02 [ ] | Condicoes possivelmente faltantes | Obter lista/referencia do PO e comparar catalogo; nao inventar faltantes. |
| D03 [ ] | Lacunas de talentos epicos/Inspiracao no VTT | Completar tags/capacidades genericas para futuras acoes do VTT. Concessao de epico ja entregue; nao criar rastreio de Inspiracao de mesa que foi dispensado. |
| D04 [~] | Bestiario: ND, XP/PB, icones e blocos | Revalidar relato, separar campos visuais, aproveitar estrutura existente e catalogo de tipos. `home/bestiary_catalog.py`, templates e dados; sem inferir mecanicas por nome. |
| D05 [~] | Organizacoes mal diagramadas e referencias/traducoes incoerentes | Ajustar Markdown/dados, espaco de imagem e layout responsivo com alturas coerentes. Feather Fall deve apontar ao card correto sem traducao literal errada. `home/views.py`, templates e dados do catalogo. |
| I01 [ ] | Integracao bot-site de missoes/participantes/boosts/recompensas | Fonte unica, IDs persistentes, participantes e resumo; escolher personagem no resgate e missao ao usar boost. Recibos idempotentes; boost dobra base, nao rank. `home/master_mission_review.py`, `home/master_market.py`, `home/character_log_review.py` e repositorio do bot. |
| I02 [~] | Aceite integrado de checkout, periodos e cancelamento | Testar mocks/sandbox, conciliacao e calendario mensal/trimestral; nao efetuar cobranca real para QA. `home/views.py`, `home/subscriptions.py`, `home/subscription_views.py`, `home/test_asaas.py`. |
| I02a [x]/[ ] | Caso de pagamento resolvido; prevencao enviada e update informado pelo PO | Codigo em `4f47c37`; confirmacao de email e login conciliam conta ativa + email verificado + Discord com locks. Outro titular ou historico anterior exige revisao assistida. 28 testes locais passaram. Pagamento real permanece resgatado com mesmo recibo; nao repetir. Instalacao informada pelo PO; nova divergencia real nao foi simulada em producao. `home/views.py`, `home/signals.py`, `home/test_payment_identity.py`. |
| I03 [~] | Documentar GET/SET para colaborador e formato Foundry | API e Excel existem; documentar filtros/campos, autenticacao, versao, previa, erro e exemplo sem segredo. `home/db_access_api.py`, `docs/catalog_api.md`, `docs/catalog_export.md`. Extensao apenas se faltar capacidade; exportacao Foundry depende de definir formato. |
| I04 [ ] | Consentimento de anuncios e requisitos externos | Conferir configuracao pela conta do titular e roteiro em `docs/adsense-consent.md`; nao inferir aprovacao do provedor por codigo. |
| I05 [~] | Consistencia de identidade apos migracoes/duplicidade de email | Usar auditoria pequena e confirmar titular/relacoes antes de merge. `home/email_identity.py`, recibos e politica de merge. Nunca excluir conta com ficha/carteira apenas por email parecido. |
| I06 [x] | API nao destrutiva e fixture reconciliado conferidos em producao | Codigo de 683a89f instalado; previa upsert retornou zero diferencas e zero exclusoes. Fixture e recibos nao publicados nesta copia. Revisoes de origem congeladas continuam pendentes em C10/C23. home/catalog_sync_api.py, home/deploy_sync.py, docs/catalog_api.md. |

## P2 - VTT e fechamento

| ID / estado | Pendencia real | Como resolver manualmente / arquivos iniciais |
| --- | --- | --- |
| V01 [~] | Continuar laboratorio 2D sem duplicar o banco/motor | Inventariar capacidade atual em `home/vtt_lab*.py` e `docs/vtt_lab.md`; implementar uma interacao completa por vez. Python-first, ficha/catalogo/tags compartilhados. |
| V02 [ ] | Movimento, dash, magias e semanticas nao cobertas | Mapear comandos ja existentes e adicionar interpretacao generica com testes de mecanica; nao programar uma regra por magia/classe. |
| V03 [ ] | Homologacao privada e 3D futuro | Acesso administrativo por link direto, sem exposicao publica acidental. 3D nao bloqueia 2D; preservar contratos reutilizaveis. |
| Q01 [ ] | Aceite integrado final | Uma matriz final com nova/legada, classe/subclasse, multiclasse, requisitos, recursos, magias, reabertura e mobile. Durante correcoes, apenas regressao proporcional ao risco. Sem contabilizar uma mesma evidencia varias vezes como progresso. |

## Ordem pratica para trabalho manual

1. Prevencao I02a ja enviada/update informado; tarefa Loremaster ja configurada.
   Realizar aceite operacional sem recreditar pagamentos.
2. C23/C10 aplicados no catalogo vivo. Completar revisoes de origem congeladas
   por operacao generica e resolver I06 por manifesto seletivo, sem restore integral.
3. Pedir aceite dos casos reais C14/C21 e conferir C02 visualmente; C15 so com
   traceback novo, sem repetir matriz generica na tentativa de adivinhar a causa.
4. Tratar H02-H07 e M05-M07 com recibos/evidencias antes de qualquer saldo.
5. Aceitar A04/A08-A11 e completar os demais dominios do inventario do portal.
6. Corrigir mural/mobile, portfolio e demais QA; depois continuar VTT e Q01.

## Fontes e limites

- Contexto manual: `docs/bonfire_db_api_integration.md`, `docs/catalog_api.md`,
  `docs/planos/20261106-central-gestao.md`.
- Relatos e evidencias: `docs/qa/20261108-relatos-consolidados.md`,
  `docs/qa/20261106-character-history-levelup.md` e arquivos por ID em `docs/qa/`.
- Dados pessoais, comprovantes, credenciais e recibos privados da operacao nao
  devem ser enviados a um chat nem incluidos na copia academica.
- Cisco, carreira e Jarvis sao frentes separadas; nao foram retomadas.
- Para encerrar ID: registrar causa, dado/motor, alteracao, teste, deploy e aceite.
  Nao existe percentual confiavel baseado apenas em contagem desta lista.
