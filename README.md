# SimplerBench

<div align="center">

![SimplerBench](https://img.shields.io/badge/SimplerBench-LLM%20Benchmark-blue?style=for-the-badge)

**A lightweight LLM benchmarking platform**

[![Bun](https://img.shields.io/badge/Bun-%23000000.svg?style=flat&logo=bun&logoColor=white)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/vite-%23646CFF.svg?style=flat&logo=vite&logoColor=white)](https://vitejs.dev/)

[Live Demo](https://your-app.vercel.app)

</div>

---

## ✨ What is SimplerBench?

SimplerBench is a **fast, modern, and easy-to-use** LLM benchmarking tool that helps you:

- 🎯 **Evaluate** multiple language models with multiple-choice questions
- 📊 **Visualize** accuracy, latency, and per-question performance
- 🚀 **Compare** models side-by-side with beautiful charts
- 🔄 **Track** performance across multiple runs
- 📈 **Share** results through an elegant web interface

Built with modern tools: **Bun** for blazing-fast runtime, **TypeScript** for type safety, and **Vite** for lightning-fast builds.

---

## 🌟 Key Features

<table>
<tr>
<td width="50%">

### 🏃‍♂️ **High Performance**

- Parallel execution across models
- Concurrent question processing
- Built on Bun for maximum speed
- Optimized aggregation pipeline

</td>
<td width="50%">

### 🎨 **Beautiful Interface**

- Clean, modern design
- Interactive leaderboard
- Per-question breakdowns
- Response comparisons

</td>
</tr>
<tr>
<td width="50%">

### 🔌 **Multiple Providers**

- OpenRouter API support
- Moonshot (Kimi) integration
- DeepSeek support
- Easy to extend

</td>
<td width="50%">

### ⚙️ **Flexible Configuration**

- JSON-based config
- Per-model parameters
- Custom system prompts
- Retry logic built-in

</td>
</tr>
</table>

---

## 🚀 Quick Start

### Prerequisites

- **[Bun](https://bun.sh/)** (latest version)
- API keys for your chosen provider(s)

### Installation

```bash
# Clone the repository
git clone https://github.com/XIVIX134/SimplerBench.git
cd SimplerBench

# Install dependencies
bun install

# Set up environment variables
echo "OPENROUTER_API_KEY=your_key_here" > .env

# Build the project
bun run build
```

### Running Benchmarks

```bash
# Run benchmarks with configured models
bun run bench

# View results in the web UI
bun run dev
```

Open **http://localhost:5173** to explore your results!

---

## 📊 Usage

### Configuration

Edit `config.json` to customize your benchmarks:

```json
{
  "models": [
    {
      "name": "GPT-4 Turbo",
      "provider": "openrouter",
      "model": "openai/gpt-4-turbo",
      "parameters": {
        "temperature": 1.0,
        "max_tokens": 4096
      },
      "runs": 5
    }
  ],
  "concurrency": 5,
  "questionConcurrency": 2
}
```

### Dataset

Your questions live in `Dataset.json`:

```json
[
  {
    "id": 1,
    "prompt": "What is 2 + 2?",
    "options": {
      "A": "3",
      "B": "4",
      "C": "5",
      "D": "6"
    },
    "correct_answer": "B"
  }
]
```

### System Prompts

Customize the system prompt in `system-prompt.txt` or per-model in config:

```json
{
  "models": [
    {
      "name": "Custom Model",
      "parameters": {
        "system_prompt": "You are an expert assistant..."
      }
    }
  ]
}
```

---

## 🎯 Advanced Features

### Retry Failed Questions

```bash
# Retry latest batch (all failed questions)
bun run bench retry

# Retry specific run
bun run bench retry 20251112065057-run3

# Retry specific question in a run
bun run bench retry 20251112065057-run3 q-10
```

### Retry Configuration

Control retry behavior in `config.json`:

```json
{
  "questionMaxAttempts": 3,
  "retryOnError": true,
  "retryOnIncorrect": false,
  "backoffBaseMs": 300,
  "backoffJitterMs": 200
}
```

### Provider-Specific Features

#### OpenRouter

```json
{
  "provider": "openrouter",
  "model": "anthropic/claude-3.5-sonnet",
  "reasoning": {
    "effort": "high"
  }
}
```

#### Moonshot (Kimi)

```json
{
  "provider": "moonshot",
  "model": "kimi-k2-thinking",
  "baseURL": "https://api.moonshot.cn/v1"
}
```

#### DeepSeek

```json
{
  "provider": "deepseek",
  "model": "deepseek-chat",
  "baseURL": "https://api.deepseek.com"
}
```

---

## 📁 Project Structure

```
SimplerBench/
├── 📂 api/                    # Vercel serverless functions
│   ├── leaderboard.ts        # GET leaderboard data
│   ├── models.ts             # GET available models
│   ├── runs.ts               # GET runs for a model
│   ├── run.ts                # GET run summary
│   ├── response.ts           # GET question response
│   ├── question-stats.ts     # GET per-question stats
│   └── question-examples.ts  # GET example responses
│
├── 📂 src/                    # Backend/CLI
│   ├── bench.ts              # Main benchmark runner
│   ├── cli.ts                # CLI interface
│   ├── runner.ts             # Execution engine
│   ├── aggregate.ts          # Results aggregation
│   ├── retry.ts              # Retry logic
│   └── providers/            # LLM provider integrations
│
├── 📂 web/                    # Frontend
│   ├── src/
│   │   ├── main.ts           # Main UI logic
│   │   └── api.ts            # API client
│   ├── styles.css            # Styling
│   └── index.html            # Entry point
│
├── 📂 responses/              # Raw benchmark results
│   └── [model]/[run]/q-*.json
│
├── 📂 results/                # Aggregated metrics
│   ├── leaderboard.json
│   └── [model]/metrics.json
│
├── 📄 config.json             # Benchmark configuration
├── 📄 Dataset.json            # Questions dataset
├── 📄 system-prompt.txt       # Default system prompt
└── 📄 vercel.json             # Vercel deployment config
```

---

## 🌐 Deploying to Vercel

SimplerBench is deployment-ready for Vercel with **zero configuration**!

### Deploy to Vercel

1. **Push to GitHub**

   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git remote add origin https://github.com/XIVIX134/SimplerBench.git
   git push -u origin main
   ```

2. **Import to Vercel**

   - Visit [vercel.com](https://vercel.com)
   - Click "New Project"
   - Import your SimplerBench repository
   - Click "Deploy" (all settings auto-detected!)

3. **Done!** 🎉
   - Your site is live at `https://your-project.vercel.app`
   - Updates deploy automatically on push

### Updating Results

```bash
# Run benchmarks locally
bun run bench

# Commit new results
git add responses/ results/
git commit -m "Update benchmark results"
git push

# Vercel auto-deploys with new data ✨
```

---

## 🛠️ Development

### Local Development Server

```bash
# Start API server + Vite dev server
bun run dev
```

This runs:

- **API Server** on `http://localhost:3000`
- **Vite Dev Server** on `http://localhost:5173` (with API proxy)

### Building

```bash
# Build everything (TypeScript + Vite)
bun run build

# Build web only
bun run build:web

# Type check
bunx tsc --noEmit
```

### Project Scripts

| Command             | Description            |
| ------------------- | ---------------------- |
| `bun run bench`     | Run benchmarks         |
| `bun run aggregate` | Aggregate results      |
| `bun run retry`     | Retry failed questions |
| `bun run serve`     | Start API server only  |
| `bun run dev`       | Full dev environment   |
| `bun run build`     | Production build       |
| `bun run build:web` | Build web assets only  |

---

## 🧪 Testing

```bash
# Type check
bunx tsc --noEmit

# Build test
bun run build

# Run dev server and test manually
bun run dev
```

---

## 📖 Documentation

### API Endpoints

| Endpoint                                    | Method | Description             |
| ------------------------------------------- | ------ | ----------------------- |
| `/api/leaderboard`                          | GET    | Get model leaderboard   |
| `/api/models`                               | GET    | List available models   |
| `/api/runs?model=X`                         | GET    | List runs for model     |
| `/api/run?model=X&run=Y`                    | GET    | Get run summary         |
| `/api/response?model=X&run=Y&question=Z`    | GET    | Get question response   |
| `/api/question-stats?model=X`               | GET    | Per-question statistics |
| `/api/question-examples?model=X&question=Z` | GET    | Example responses       |

### Data Format

#### Response Format (`q-*.json`)

```json
{
  "question_id": 1,
  "model_answer_raw": "The answer is B...",
  "predicted_choice": "B",
  "correct_answer": "B",
  "is_correct": true,
  "latency_ms": 1234,
  "prompt_tokens": 100,
  "completion_tokens": 50
}
```

#### Leaderboard Format

```json
[
  {
    "model_name": "GPT-4 Turbo",
    "folder": "gpt-4-turbo",
    "accuracy": 0.95,
    "accuracy_all": 0.94,
    "avg_latency_ms": 1500,
    "total_runs": 20
  }
]
```

## 🐛 Troubleshooting

### Common Issues

**Build Fails**

```bash
# Clear cache and rebuild
rm -rf node_modules dist web/dist
bun install
bun run build
```

**API Returns 404**

```bash
# Ensure data exists
ls responses/
ls results/

# Check file structure
bun run aggregate
```

**TypeScript Errors**

```bash
# Run type check
bunx tsc --noEmit

# Check tsconfig.json
cat tsconfig.json
```

---

## 🙏 Built With

- **[Bun](https://bun.sh/)** - Fast all-in-one JavaScript runtime
- **[TypeScript](https://www.typescriptlang.org/)** - Type-safe JavaScript
- **[Vite](https://vitejs.dev/)** - Next generation frontend tooling
- **[Vercel](https://vercel.com/)** - Deployment platform

---

<div align="center">

Made with ❤️ by [XIVIX134](https://github.com/XIVIX134)

</div>
