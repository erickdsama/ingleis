package keys

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRoundTrip(t *testing.T) {
	tok, err := Encrypt("s3cret", "sk-ant-abc", make([]byte, 12))
	if err != nil {
		t.Fatal(err)
	}
	if got, err := Decrypt("s3cret", tok); err != nil || got != "sk-ant-abc" {
		t.Fatalf("got %q %v", got, err)
	}
	if _, err := Decrypt("other", tok); err == nil {
		t.Fatal("wrong secret must fail")
	}
}

// Produced by api/app/keys.py: AESGCM(sha256(b"ingleis-user-keys:s3cret")).encrypt(b"\0"*12, b"sk-ant-abc", None).
func TestPythonVector(t *testing.T) {
	if got, err := Decrypt("s3cret", pyVector); err != nil || got != "sk-ant-abc" {
		t.Fatalf("got %q %v", got, err)
	}
}

const pyVector = "v1:AAAAAAAAAAAAAAAAKroKZ8cZOCrbkH5+97lFb0audUCnq2Xd72s="

func TestAnthropicLookup(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, `TRUNCATE users CASCADE`); err != nil {
		t.Fatal(err)
	}
	var owner, tester, own string
	q := `INSERT INTO users (id, email, password_hash, server_keys, created_at) VALUES (gen_random_uuid(), $1, 'x', $2, now()) RETURNING id::text`
	_ = pool.QueryRow(ctx, q, "o@x", true).Scan(&owner)
	_ = pool.QueryRow(ctx, q, "t@x", false).Scan(&tester)
	_ = pool.QueryRow(ctx, q, "k@x", false).Scan(&own)
	tok, _ := Encrypt("sec", "sk-ant-own", make([]byte, 12))
	if _, err := pool.Exec(ctx, `INSERT INTO user_api_keys (user_id, provider, ciphertext, last4) VALUES ($1, 'anthropic', $2, '-own')`, own, tok); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ uid, want string }{{owner, "sk-server"}, {tester, ""}, {own, "sk-ant-own"}} {
		if got, err := Anthropic(ctx, pool, "sec", "sk-server", tc.uid); err != nil || got != tc.want {
			t.Errorf("%s: got %q %v, want %q", tc.uid, got, err, tc.want)
		}
	}
}
