# Consulta da recuperação por chave de integração (somente leitura)

Rotas de **leitura pura** dos lotes e provas de recuperação, para a secretaria
acompanhar e conferir **antes e depois do envio ao Harmohub**, sem abrir o
navegador e sem sessão.

Elas não alteram nada no banco. Em especial, **não** marcam o lote nem as
provas como `impresso` (o `GET /api/recovery/[roundId]/pdf` continua fazendo
isso — é intencional e documentado).

## Autenticação

Header `Authorization: Bearer <chave>` com a variável de ambiente
`RECOVERY_READ_INTEGRATION_KEY`.

- É uma chave **separada** do token emissor (`HARMOHUB_RECOVERY_AEE_TOKEN`).
- Escopo **somente leitura**: ela não libera a rota emissora nem nenhuma rota
  que grava.
- **Revogar** = trocar o valor da variável e reiniciar o serviço (a rotação
  invalida todo mundo que usava a chave antiga).

Gerar uma chave (≥ 32 caracteres):

```bash
openssl rand -hex 32
```

## Endpoints

### 1. Lotes do ano

```
GET /api/integrations/recovery/rounds?anoLetivo=2026
```

Retorna `turma`, `disciplina`, `periodo`, `status`, `total`, `revisados` e
`pendentes` de cada lote. `revisados` = provas com correção `revisado`,
presença `presente` e nota 0–10 válida (o mesmo critério do emissor, então o
número bate com o que foi — ou será — enviado ao Harmohub). `pendentes` =
`total - revisados`.

```bash
curl -sS \
  -H "Authorization: Bearer $RECOVERY_READ_INTEGRATION_KEY" \
  "https://<servidor>/api/integrations/recovery/rounds?anoLetivo=2026"
```

### 2. Provas de um lote

```
GET /api/integrations/recovery/rounds/[roundId]/exams
```

Retorna, por aluno: `aluno`, `status` (da correção: `pendente`/`revisado`),
`presenca` (`presente`/`ausente`) e `nota` (0–10) **quando revisada**.

```bash
curl -sS \
  -H "Authorization: Bearer $RECOVERY_READ_INTEGRATION_KEY" \
  "https://<servidor>/api/integrations/recovery/rounds/123/exams"
```

## Erros

- `401` — chave ausente ou incorreta.
- `503` — `RECOVERY_READ_INTEGRATION_KEY` não configurada (ou curta demais) no
  servidor.
- `400` — parâmetro `anoLetivo` ausente/inválido (rota 1) ou id inválido
  (rota 2).
- `404` — lote não encontrado (rota 2).

## Configuração

Em produção, adicionar ao mesmo arquivo de secrets que já guarda o token do
emissor (`recovery-aee.env`, no Prova TRI):

```
RECOVERY_READ_INTEGRATION_KEY=<chave de leitura>
```

No ambiente local/de DEV, adicionar ao `.env.local` (a chave também está
documentada no `.env.example`).
