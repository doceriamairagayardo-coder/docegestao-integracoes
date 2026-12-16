# DoceGestão

O sistema de gestão da Maira Gayardo Doceria, hospedado na Vercel com banco no Supabase, e o servidor que o liga ao WhatsApp, Instagram, iFood e Keeta.

- `/gestao`: o sistema (login por e-mail e senha). O código está em `public/gestao/`.
- `delivery.mairagayardodoceria.com.br` (ou `/delivery`): o cardápio digital para os clientes pedirem. O código está em `public/delivery/`.

- Recebe os avisos dessas plataformas 24 horas por dia e guarda no Supabase.
- Serve um conector personalizado do Claude (`/api/mcp`) que o DoceGestão usa para buscar novidades e enviar mensagens.

O passo a passo completo está no documento "Plano de hospedagem e integrações do DoceGestão", aba Passo a passo.

## Endereços

| Endereço | Para que serve |
| --- | --- |
| `/gestao` | O DoceGestão |
| `/api/config` | Endereço e chave pública do Supabase para a tela de login |
| `/api/delivery/cardapio` | Cardápio público (catálogos ligados em Delivery, bairros e taxas) |
| `/api/delivery/pedido` | Recebe o pedido do cardápio, confere preços e taxa e grava em Pedidos (origem Delivery) |
| `/api/delivery/foto` | Fotos dos produtos do cardápio |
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

1. Supabase: rode `supabase/tabelas.sql` e depois `supabase/gestao.sql` no SQL Editor. A primeira conta criada em `/gestao` vira a dona.
2. Vercel: importe este repositório e cadastre as variáveis de `.env.example` em Settings > Environment Variables.
   O projeto está no plano Pro (desde 2026-12-16): o Hobby limita as funções em `api/` a 12 e os deploys por dia.
3. Claude: adicione o conector com a URL `https://SEU-ENDERECO/api/mcp` e a chave `MCP_API_KEY`.

Nunca coloque chaves reais neste repositório.

## Cardápio de delivery

1. No DoceGestão, em Catálogos, abra o catálogo que vai para o site e ligue **Delivery**. Só os produtos desse catálogo aparecem, com o preço dele. Produto com estoque zerado aparece como Esgotado.
2. A taxa de entrega vem da tabela de bairros (Minha empresa). O WhatsApp, o horário, o endereço e a chave Pix também vêm de Minha empresa.
3. Opcional, no documento `config/empresa`, campo `delivery`: `aberto` (false fecha os pedidos), `aviso`, `minimo`, `tempo` ("40 a 60 min"), `entrega`/`retirada` (false desliga), `cor`.
4. Na Vercel, em Settings > Domains, adicione `delivery.mairagayardodoceria.com.br`. Qualquer endereço que comece com `delivery.` abre o cardápio; os outros continuam abrindo a Gestão.

O pedido entra na fila da Produção com o marcador Delivery, número próprio, endereço, bairro, taxa e forma de pagamento. O cliente é achado pelo telefone ou cadastrado. Depois de enviar, a pessoa pode mandar o resumo no WhatsApp da loja.

## Como o sistema funciona fora do Claude

`public/gestao/index.html` é o mesmo sistema que rodava como artefato do Claude. O arquivo `public/gestao/plataforma.js` faz o papel do Claude: guarda os dados na tabela `docs` do Supabase (uma linha por registro, com atualização ao vivo), cuida do login e dos downloads. As regras de quem pode ler e gravar ficam no banco (`supabase/gestao.sql`).

Para gerar `public/gestao/index.html` de novo a partir do HTML do artefato: `python3 ferramentas/gerar_gestao.py caminho/do/index.html`.

## Desenvolvimento

```
npm install
npm run check   # confere os tipos
npm test        # testes
```
