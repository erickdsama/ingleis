// Worker for long-running jobs (River on Postgres): session evaluation, uploaded meetings and
// personal scenarios.
//
//	worker migrate   apply River's tables (run before the API enqueues anything)
//	worker           run the job processor
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivermigrate"

	"github.com/erickdsama/ingleis/worker/internal/audio"
	"github.com/erickdsama/ingleis/worker/internal/jobs"
	"github.com/erickdsama/ingleis/worker/internal/llm"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Same DATABASE_URL as the API; strip SQLAlchemy's driver suffix if present.
	dsn := strings.Replace(env("DATABASE_URL", "postgres://ingleis:ingleis@localhost:5442/ingleis"), "postgresql+psycopg://", "postgres://", 1)
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		log.Error("db", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := migrate(ctx, pool, log); err != nil {
		log.Error("river migrate", "err", err)
		os.Exit(1)
	}
	if len(os.Args) > 1 && os.Args[1] == "migrate" {
		return
	}

	// With an Anthropic key the evaluator is Claude; without one, a fake that keeps the pipeline
	// working for development (its corrections are placeholders).
	model := env("EVAL_MODEL", "claude-opus-5-5")
	var client llm.Client = llm.Fake{}
	if key := os.Getenv("ANTHROPIC_API_KEY"); key != "" && env("LLM_PROVIDER", "anthropic") == "anthropic" {
		client = llm.NewClaude(key, model)
	} else {
		model = "fake"
	}

	workers := river.NewWorkers()
	// Personal scenarios are short creative writing: always the cheaper model.
	river.AddWorker(workers, &jobs.PlanScenariosWorker{Pool: pool, LLM: client, Model: env("EVAL_MODEL_CHEAP", "claude-sonnet-5-5")})
	river.AddWorker(workers, &jobs.TranscribeMeetingWorker{Pool: pool, Audio: audio.New(env("AUDIO_URL", "http://localhost:8090"))})
	river.AddWorker(workers, &jobs.EvaluateWorker{Pool: pool, Audio: audio.New(env("AUDIO_URL", "http://localhost:8090")), LLM: client, Model: model, CheapModel: env("EVAL_MODEL_CHEAP", "claude-sonnet-5-5")})

	rc, err := river.NewClient(riverpgxv5.New(pool), &river.Config{
		// Whisper is CPU-heavy: one evaluation at a time by default.
		Queues:  map[string]river.QueueConfig{river.QueueDefault: {MaxWorkers: 1}},
		Workers: workers,
		Logger:  log,
	})
	if err != nil {
		log.Error("river client", "err", err)
		os.Exit(1)
	}
	log.Info("worker starting", "llm", client.Name(), "model", model)
	if err := rc.Start(ctx); err != nil {
		log.Error("river start", "err", err)
		os.Exit(1)
	}
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	_ = rc.Stop(shutdown)
}

func migrate(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) error {
	m, err := rivermigrate.New(riverpgxv5.New(pool), nil)
	if err != nil {
		return err
	}
	res, err := m.Migrate(ctx, rivermigrate.DirectionUp, nil)
	if err != nil {
		return err
	}
	for _, v := range res.Versions {
		log.Info("river migration applied", "version", v.Version)
	}
	return nil
}
