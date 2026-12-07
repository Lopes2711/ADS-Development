# Gestão de Horários ISCTE

Aplicação web para gerir horários académicos, validar regras, sugerir/alocar salas e avaliar o impacto de alterações pontuais.

## Funcionalidades

### Requisito 2 — Modelo de dados e validação
- Modelo relacional em Prisma/SQLite para unidades curriculares, turnos, aulas, docentes, salas, características, regras, horários e violações.
- Ativação/desativação de regras.
- Deteção de blocos consecutivos que excedem a duração configurada.
- Deteção de sobreposições de docentes, turnos e salas.
- Validação de capacidade, tipo de sala e salas por atribuir.
- Violações associadas ao horário em que foram detetadas.

### Requisito 4 — Alocação de salas
- Sugestões por aula com base na disponibilidade, capacidade, tipo de sala e características obrigatórias.
- Otimização global com Google OR-Tools CP-SAT: o solver atribui salas a todas as aulas em conjunto, evita conflitos de utilização simultânea, tenta respeitar o tipo de sala e preserva atribuições válidas quando possível.
- As aulas para as quais não existe uma atribuição compatível ficam explicitamente sem sala, com uma razão.

O otimizador de salas **não altera a hora das aulas** nesta fase. Trabalha sobre os intervalos temporais já existentes.

### Requisito 8 — Alterações ad-hoc
- Criação de cenários independentes para desdobramento de turnos e alteração de docente.
- Cada cenário é uma cópia do horário oficial e mantém as suas próprias aulas e violações.
- O horário oficial não é alterado durante a simulação.
- A página de mudanças apresenta as violações detetadas em cada cenário.

O desdobramento cria inicialmente os dois grupos no mesmo intervalo temporal, para tornar visíveis os conflitos que ainda precisam de ser resolvidos. A otimização automática de novos períodos e a comparação quantitativa da qualidade antes/depois são trabalho por concluir.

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
3. ESLint e build de produção.
4. Instalação das dependências Python e testes do solver.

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
│   ├── Dockerfile
│   └── requirements.txt
├── src/
│   ├── app/
│   │   ├── actions.ts
│   │   ├── horarios/
│   │   ├── regras/
│   │   ├── alocacao/
│   │   └── mudancas/
│   ├── components/
│   └── lib/
│       ├── prisma.ts
│       ├── ruleEngine.ts
│       └── seed.ts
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
| `npx prisma studio` | Abre uma interface para consultar a BD |
| `npx prisma migrate dev` | Aplica migrações em desenvolvimento |
| `npx prisma generate` | Gera o Prisma Client |

## Estado e próximos passos

A aplicação já dispõe de validação de regras por horário, sugestões locais de salas, um primeiro otimizador global de salas CP-SAT e cenários independentes para alterações ad-hoc.

Próximas etapas:
- Importação e normalização dos ficheiros reais de horários e salas.
- Gestão de slots/períodos disponíveis e otimização das horas das aulas.
- Possibilidade de corrigir conflitos dentro de cada cenário (por exemplo, atribuir um novo período ou docente).
- Comparação da qualidade do horário base com cada cenário e estratégia de perturbação mínima.
- Paginação e otimização das páginas para conjuntos de dados extensos.

