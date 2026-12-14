# DoceGestão Integrações

Servidor que liga o DoceGestão (artefato do Claude) ao WhatsApp, Instagram, iFood e Keeta.

- Recebe os avisos dessas plataformas 24 horas por dia e guarda no Supabase.
- Serve um conector personalizado do Claude (`/api/mcp`) que o DoceGestão usa para buscar novidades e enviar mensagens.

O passo a passo completo está no documento "Plano de hospedagem e integrações do DoceGestão", aba Passo a passo.

## Endereços

| Endereço | Para que serve |
| --- | --- |
| `/api/saude` | Teste rápido: mostra se o banco e as integrações estão configurados |
| `/api/mcp` | Conector do Claude (exige `Authorization: Bearer MCP_API_KEY`) |
| `/api/webhooks/meta` | Avisos do WhatsApp e do Instagram |

## Ferramentas do conector

| Ferramenta | O que faz |
| --- | --- |
| `situacao` | Integrações ligadas e quantas novidades esperam |
| `novidades` | Mensagens e pedidos ainda não registrados no DoceGestão |
| `marcar_lido` | Marca itens como registrados |
| `conversa` | Últimas mensagens com um cliente |
| `enviar_whatsapp` | Texto livre (até 24 h após o cliente escrever) ou modelo aprovado |
| `enviar_instagram` | Responde o Direct (até 24 h após o cliente escrever) |

iFood e Keeta entram nas fases 4 e 5.

## Configuração

1. Supabase: rode `supabase/tabelas.sql` no SQL Editor.
2. Vercel: importe este repositório e cadastre as variáveis de `.env.example` em Settings > Environment Variables.
3. Claude: adicione o conector com a URL `https://SEU-ENDERECO/api/mcp` e a chave `MCP_API_KEY`.

Nunca coloque chaves reais neste repositório.

## Desenvolvimento

```
npm install
npm run check   # confere os tipos
npm test        # testes
```
