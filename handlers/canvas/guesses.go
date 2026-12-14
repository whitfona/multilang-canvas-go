package canvas

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	laravel "go.laravel.com"
	"go.laravel.com/httpclient"
	"go.laravel.com/redis"
	"go.laravel.com/web"
)

type Model struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Provider string `json:"provider"`
}

var Models = []Model{
	{"claude-haiku-5-5", "Claude Haiku 5.5", "Anthropic"},
	{"openai/gpt-6-sol", "GPT-6 Sol", "OpenAI"},
	{"google/gemma-4-31b", "Gemma 4", "Google"},
	{"xai/grok-4-7", "Grok 4.7", "xAI"},
	{"moonshotai/kimi-k3-1-highspeed", "Kimi K3.1", "Moonshot"},
}

const (
	instructions = "You are playing Pictionary at a Laravel meetup. People draw quick sketches together on a shared canvas. " +
		"Guess what the sketch shows in at most 8 words. If the canvas is empty or only scribbles, say so playfully."
	question   = "What does this sketch show?"
	pngPrefix  = "data:image/png;base64,"
	cooldownMs = 4000
)

type GuessRequest struct {
	ClientID string `json:"clientId"`
	Model    string `json:"model"`
	Image    string `json:"image"`
}

type Guess struct {
	ID         string  `json:"id"`
	ClientID   string  `json:"clientId"`
	Model      string  `json:"model"`
	ModelLabel string  `json:"modelLabel"`
	Provider   string  `json:"provider"`
	Adapter    string  `json:"adapter"`
	Guess      *string `json:"guess,omitempty"`
	Error      string  `json:"error,omitempty"`
	Ms         int64   `json:"ms,omitempty"`
	CreatedAt  string  `json:"createdAt,omitempty"`
}

func StoreGuess(r *web.Request) *web.Response {
	input, err := r.JSON[GuessRequest]()
	if err != nil {
		return web.Fail(err)
	}
	model, ok := findModel(input.Model)
	if !ok || input.ClientID == "" || len(input.ClientID) > 64 || !strings.HasPrefix(input.Image, pngPrefix) || len(input.Image) > 1_000_000 {
		return web.JSON(map[string]string{"message": "The guess request is invalid."}).WithStatus(http.StatusUnprocessableEntity)
	}

	key := gatewayKey()
	if key == "" {
		return web.JSON(map[string]string{"message": "The Model Gateway isn't attached to this environment."}).WithStatus(http.StatusServiceUnavailable)
	}

	// One guess per window across all three apps, so a busy room can't drain the credits.
	window := fmt.Sprintf("canvas:ai:%d", nowMs()/cooldownMs)
	count, err := redis.From(r).Incr(r, window).Result()
	if err != nil {
		return web.Fail(err)
	}
	if count > 1 {
		return web.JSON(map[string]string{"message": "Someone just asked the AI. Try again in a few seconds."}).WithStatus(http.StatusTooManyRequests)
	}
	redis.From(r).Expire(r, window, 10*time.Second)

	guess := Guess{ID: uuid.NewString(), ClientID: input.ClientID, Model: model.ID, ModelLabel: model.Label, Provider: model.Provider, Adapter: "go"}
	publish(r, "ai.thinking", guess)

	started := time.Now()
	answer, err := ask(r, key, model.ID, strings.TrimPrefix(input.Image, pngPrefix))
	status := http.StatusCreated
	if err != nil {
		laravel.Report(r, err)
		guess.Error = model.Label + " didn't answer. Try another model."
		status = http.StatusBadGateway
	} else {
		guess.Guess = &answer
	}
	guess.Ms = time.Since(started).Milliseconds()
	guess.CreatedAt = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	publish(r, "ai.guessed", guess)

	return web.JSON(map[string]any{"guess": guess}).WithStatus(status)
}

// Claude models speak the Anthropic Messages format; every other model speaks OpenAI Chat Completions.
func ask(r *web.Request, key, model, image string) (string, error) {
	client := httpclient.Timeout(15 * time.Second)

	if strings.HasPrefix(model, "claude-") {
		res, err := client.Header("x-api-key", key).
			Header("anthropic-version", "2023-06-01").
			JSON(map[string]any{
				"model":      model,
				"max_tokens": 400,
				"system":     instructions,
				"messages": []any{map[string]any{"role": "user", "content": []any{
					map[string]any{"type": "image", "source": map[string]string{"type": "base64", "media_type": "image/png", "data": image}},
					map[string]any{"type": "text", "text": question},
				}}},
			}).
			PostJSON[struct {
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		}](r, gatewayURL()+"/v1/anthropic/v1/messages")
		if err != nil {
			return "", err
		}
		for _, block := range res.Content {
			if block.Type == "text" {
				return clean(block.Text)
			}
		}

		return "", errors.New("canvas: the model returned no text")
	}

	res, err := client.Token(key).
		JSON(map[string]any{
			"model":                 model,
			"max_completion_tokens": 400,
			"messages": []any{
				map[string]any{"role": "system", "content": instructions},
				map[string]any{"role": "user", "content": []any{
					map[string]any{"type": "text", "text": question},
					map[string]any{"type": "image_url", "image_url": map[string]string{"url": pngPrefix + image}},
				}},
			},
		}).
		PostJSON[struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}](r, gatewayURL()+"/v1/openai/v1/chat/completions")
	if err != nil {
		return "", err
	}
	if len(res.Choices) == 0 {
		return "", errors.New("canvas: the model returned no choices")
	}

	return clean(res.Choices[0].Message.Content)
}

func clean(text string) (string, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return "", errors.New("canvas: the model returned an empty answer")
	}
	if runes := []rune(text); len(runes) > 120 {
		text = string(runes[:117]) + "..."
	}

	return text, nil
}

func findModel(id string) (Model, bool) {
	for _, m := range Models {
		if m.ID == id {
			return m, true
		}
	}

	return Model{}, false
}

func gatewayKey() string {
	return env("LARAVEL_CLOUD_MODEL_GATEWAY_API_KEY", "")
}

func gatewayURL() string {
	return strings.TrimRight(env("LARAVEL_CLOUD_MODEL_GATEWAY_URL", "https://gateway.laravel.cloud"), "/")
}
