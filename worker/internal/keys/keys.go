// Package keys reads the learners' own API keys, saved encrypted by the API (api/app/keys.py):
// "v1:" + base64(nonce[12] + AES-256-GCM ciphertext), key = SHA-256("ingleis-user-keys:" + secret)
// where secret is KEYS_SECRET, or JWT_SECRET when that is empty.
package keys

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DevSecret is the API's default JWT_SECRET: same fallback so a dev install works untouched.
const DevSecret = "dev-only-secret-change-me-0000000000000000"

func aead(secret string) (cipher.AEAD, error) {
	k := sha256.Sum256([]byte("ingleis-user-keys:" + secret))
	block, err := aes.NewCipher(k[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func Encrypt(secret, plain string, nonce []byte) (string, error) {
	g, err := aead(secret)
	if err != nil {
		return "", err
	}
	return "v1:" + base64.StdEncoding.EncodeToString(append(nonce, g.Seal(nil, nonce, []byte(plain), nil)...)), nil
}

func Decrypt(secret, token string) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(token, "v1:"))
	if err != nil {
		return "", err
	}
	if len(raw) < 12+16 {
		return "", errors.New("key ciphertext too short")
	}
	g, err := aead(secret)
	if err != nil {
		return "", err
	}
	plain, err := g.Open(nil, raw[:12], raw[12:], nil)
	if err != nil {
		return "", errors.New("key unreadable (server secret changed?)")
	}
	return string(plain), nil
}

// Anthropic returns the key to use for this learner: their own if saved and readable, else the
// server's when they are the owner (users.server_keys). Empty: they have none.
func Anthropic(ctx context.Context, pool *pgxpool.Pool, secret, serverKey, userID string) (string, error) {
	var ct *string
	var owner bool
	err := pool.QueryRow(ctx, `
		SELECT k.ciphertext, u.server_keys FROM users u
		LEFT JOIN user_api_keys k ON k.user_id = u.id AND k.provider = 'anthropic'
		WHERE u.id = $1`, userID).Scan(&ct, &owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if ct != nil {
		if k, derr := Decrypt(secret, *ct); derr == nil && k != "" {
			return k, nil
		}
	}
	if owner {
		return serverKey, nil
	}
	return "", nil
}
