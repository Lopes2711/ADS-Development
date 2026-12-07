# Gestão de Horários ISCTE

Aplicação web para gerir horários académicos, validar regras, sugerir/alocar salas e avaliar o impacto de alterações pontuais.

## Funcionalidades

### Interface
- Navegação principal reduzida a Resumo, Horário, Problemas, Salas e Simulações.
- Importação de dados disponível como ação secundária.
- Formulários e detalhes avançados são apresentados apenas quando necessários.


### Requisito 2 — Modelo de dados e validação
- Modelo relacional em Prisma/SQLite para unidades curriculares, turnos, aulas, docentes, salas, características, regras, horários e violações.
- Ativação/desativação de regras.
- Edição do limite máximo de aulas consecutivas (60 a 480 minutos, em intervalos de 15 minutos), com reavaliação automática.
- Deteção de blocos consecutivos que excedem a duração configurada.
- Deteção de sobreposições de docentes, turnos, salas e coortes/turmas de estudantes.
- Validação de capacidade, tipo de sala, características obrigatórias e salas por atribuir.
- Pedidos de sala que não sejam reconhecidos ficam assinalados para revisão; o solver não inventa uma categoria.
- Aulas marcadas como "Não necessita de sala" não geram violações de capacidade/tipo/equipamento, mesmo quando o CSV contém uma sala informativa.
- Violações associadas ao horário em que foram detetadas.

### Requisito 4 — Alocação de salas
- Sugestões por aula com base na disponibilidade, capacidade, tipo de sala e características obrigatórias.
- Otimização global com Google OR-Tools CP-SAT: o solver atribui salas a todas as aulas em conjunto, evita conflitos de utilização simultânea, tenta respeitar o tipo de sala e preserva atribuições válidas quando possível.
- As aulas para as quais não existe uma atribuição compatível ficam explicitamente sem sala, com uma razão.

O otimizador de salas **não altera a hora das aulas**. Trabalha sobre os intervalos temporais já existentes. A otimização temporal é uma ação separada, utilizada nos cenários ad-hoc.

### Requisito 8 — Alterações ad-hoc
- Criação de cenários independentes para desdobramento de turnos e alteração de docente.
- Cada cenário é uma cópia do horário oficial e mantém as suas próprias aulas e violações.
- O horário oficial não é alterado durante a simulação.
- A página de mudanças apresenta as violações e a diferença face ao horário oficial.
- No desdobramento, o solver procura um deslocamento temporal comum para todas as ocorrências do grupo B, minimizando a perturbação e evitando conflitos de docente, sala, turno e coorte.
- Na mudança de docente, é possível selecionar uma aula envolvida numa sobreposição e procurar o menor deslocamento temporal viável.
- Depois da reparação temporal, a aplicação tenta otimizar as salas do cenário.

O solver temporal mantém a aula no mesmo dia, preserva a duração, testa intervalos de 15 minutos entre as 08:00 e as 22:00 e minimiza o desfasamento em relação ao horário original. A alteração continua a ser uma simulação até ser aplicada por uma ação futura de aprovação.

---

## Tecnologias

- **Frontend e aplicação:** Next.js 16 App Router, React 19, TypeScript e Tailwind CSS v4.
- **Persistência:** SQLite e Prisma ORM.
- **Motor de otimização:** Python, FastAPI e Google OR-Tools CP-SAT.
- **Qualidade:** ESLint, TypeScript build e testes pytest para o solver.

## Requisitos para desenvolvimento local

- Node.js 22 LTS (ou versão compatível com Next.js 16)
- npm 10+
- Python 3.10+
- Git

## Instalação da aplicação web

1. Clonar o repositório e entrar na pasta:

```bash
git clone <repository-url>
cd ADS-Development
```

2. Instalar dependências:

```bash
npm ci
```

3. Criar o ficheiro local de ambiente:

```bash
cp .env.example .env
```

No Windows PowerShell, pode usar:

```powershell
Copy-Item .env.example .env
```

4. Aplicar as migrações e gerar o Prisma Client:

```bash
npx prisma migrate dev
npx prisma generate
```

5. Iniciar a aplicação:

```bash
npm run dev
```

Abrir http://localhost:3000.

A base de dados SQLite é local. Não é necessário configurar um serviço de base de dados externo.

## Importar os CSVs de exemplo

O repositório não contém os ficheiros CSV de origem. Guarda localmente os dois ficheiros facultados no enunciado em `data/raw` com estes nomes:

```text
data/raw/HorarioDeExemplo.csv
data/raw/ClassroomsCatalog.csv
```

Depois, a partir da raiz do projeto:

```bash
npm run import:timetable -- --timetable "./data/raw/HorarioDeExemplo.csv" --rooms "./data/raw/ClassroomsCatalog.csv"
```

O importador:
- Lê CSV separado por ponto e vírgula, incluindo campos entre aspas e identificadores de salas preservados como texto.
- Importa as unidades curriculares, turnos, turmas, salas, capacidades e características.
- Guarda os requisitos de sala por aula, porque podem variar dentro do mesmo turno.
- Distingue as aulas que necessitam de sala das que dizem explicitamente "Não necessita de sala".
- Cria o horário "Horário de Exemplo (CSV — 2022)" como horário principal e reavalia as regras.
- Pode ser executado novamente sem apagar outros horários ou entidades não relacionadas.

A fonte contém 26.019 linhas: 26.003 têm data e intervalo válido; 16 linhas sem data são ignoradas. O catálogo contém 131 salas. Quando uma sala usada no horário não aparece no catálogo (por exemplo, 0S08), é criada uma entrada de referência com a informação disponível no horário. O ficheiro de horários não contém os docentes, por isso os docentes ficam por atribuir; não são inventadas associações. Na página **Mudanças Ad-hoc**, podes criar os registos de docentes e associá-los às ocorrências ainda sem docente de cada turno. A alteração pontual de docente continua a ser simulada num cenário separado.

Os CSVs não devem ser adicionados ao Git. A pasta `data/raw` deve permanecer local.

Resumo observado nos ficheiros de exemplo: 26.019 linhas no horário (26.003 com data válida e 16 sem data), 759 unidades curriculares, 1.727 combinações UC/turno, 131 salas no catálogo e uma sala usada no horário (`0S08`) ausente do catálogo, criada como referência. Há 1.255 ocorrências marcadas como "Não necessita de sala" (30 têm uma sala indicada na origem) e 1.013 ocorrências que necessitam de sala mas não têm uma atribuída.

## Iniciar o serviço CP-SAT

O botão **Otimizar alocação global** na página de alocação precisa de um serviço Python ativo.

Num segundo terminal:

```bash
cd solver
python -m venv .venv
```

Ativar o ambiente virtual:

```powershell
# Windows PowerShell
.venv\\Scripts\\Activate.ps1
```

```bash
# Git Bash
source .venv/Scripts/activate
```

Instalar dependências e iniciar a API:

```bash
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

A configuração no ficheiro `.env` da aplicação Next.js deve conter:

```env
ROOM_SOLVER_URL="http://127.0.0.1:8000"
```

A API disponibiliza:
- Estado do serviço: http://127.0.0.1:8000/health
- Documentação interativa: http://127.0.0.1:8000/docs
- `POST /solve/rooms`: atribuição global de salas
- `POST /solve/shift-time`: deslocamento temporal mínimo de uma ou mais aulas relacionadas

É necessário reiniciar o servidor Next.js depois de alterar variáveis de ambiente.

### Executar o solver com Docker

Na pasta `solver`:

```bash
docker build -t iscte-room-solver .
docker run --rm -p 8000:8000 iscte-room-solver
```

## Testes e verificações

Na raiz do projeto:

```bash
npm run lint
npm run build
```

Testes do serviço CP-SAT:

```bash
cd solver
python -m pip install -r requirements.txt
python -m pytest -q tests
```

O GitHub Actions executa automaticamente:
1. Instalação limpa das dependências Node.
2. Aplicação das migrações e geração do Prisma Client.
3. Testes do parser CSV.
4. Duas importações consecutivas dos CSVs de teste e verificação de que não existem duplicados, de que pedidos não mapeados são assinalados e de que aulas sem necessidade de sala não geram erros de capacidade.
5. ESLint e build de produção.
6. Instalação das dependências Python e testes do solver.

## Estrutura relevante

```text
ADS-Development/
├── .github/workflows/ci.yml
├── prisma/
│   ├── migrations/
│   └── schema.prisma
├── solver/
│   ├── app/main.py
│   ├── tests/test_solver.py
│   └── requirements.txt
├── src/
│   ├── app/
│   │   ├── actions/
│   │   │   ├── rules.ts
│   │   │   ├── rooms.ts
│   │   │   ├── scenarios.ts
│   │   │   ├── professors.ts
│   │   │   └── shared.ts
│   │   ├── horarios/
│   │   ├── regras/
│   │   ├── alocacao/
│   │   └── mudancas/
│   ├── components/
│   │   └── PageHeader.tsx
│   └── lib/
│       ├── prisma.ts
│       └── ruleEngine.ts
├── .env.example
└── package.json
```

## Comandos úteis

| Comando | Descrição |
|---|---|
| `npm run dev` | Inicia o Next.js em desenvolvimento |
| `npm run build` | Cria a versão de produção |
| `npm run start` | Inicia a versão de produção |
| `npm run lint` | Executa o ESLint |
| `npm run import:timetable -- --timetable <ficheiro> --rooms <ficheiro>` | Importa o horário e o catálogo de salas |
| `npm run test:csv` | Testa o parser CSV |
| `npx prisma studio` | Abre uma interface para consultar a BD |
| `npx prisma migrate dev` | Aplica migrações em desenvolvimento |
| `npx prisma generate` | Gera o Prisma Client |

## Estado e próximos passos

A aplicação já dispõe de validação de regras por horário, sugestões locais de salas, um primeiro otimizador global de salas CP-SAT e cenários independentes para alterações ad-hoc.

Próximas etapas:
- Importação de associações de docentes a partir de uma fonte de dados própria, quando existir. O CSV atual não inclui essa informação; a associação manual por turno já está disponível.
- Gestão de slots/períodos disponíveis e otimização das horas das aulas.
- Aprovação/publicação de um cenário após revisão.
- Introdução de janelas de disponibilidade e preferências dos docentes.
- Otimização temporal de conjuntos mais gerais de aulas e escolha de dias alternativos, não apenas deslocamentos dentro do mesmo dia.
- Importação de associações de docentes a partir de uma fonte de dados própria, quando existir.
- Paginação e otimização das páginas para conjuntos de dados extensos.

