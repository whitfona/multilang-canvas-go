package canvas

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"runtime"
	"strconv"
	"time"

	"github.com/google/uuid"
	laravel "go.laravel.com"
	"go.laravel.com/broadcast"
	"go.laravel.com/config"
	"go.laravel.com/redis"
	"go.laravel.com/web"
)

const (
	strokesKey  = "canvas:strokes"
	strokeTTLMs = 10000
	channel     = "canvas"
)

var (
	colorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	brushes      = map[string]bool{"round": true, "marker": true, "spray": true, "pixel": true}
)

type Stroke struct {
	ID        string   `json:"id"`
	ClientID  string   `json:"clientId"`
	Brush     string   `json:"brush"`
	Color     string   `json:"color"`
	Width     int      `json:"width"`
	Points    [][2]int `json:"points"`
	Adapter   string   `json:"adapter"`
	CreatedAt string   `json:"createdAt"`
}

type Cursor struct {
	ClientID string `json:"clientId"`
	X        *int   `json:"x"`
	Y        *int   `json:"y"`
	Adapter  string `json:"adapter"`
}

func Page(*web.Request) *web.Response {
	return web.File("public/canvas/index.html")
}

func HowItWorks(*web.Request) *web.Response {
	return web.File("public/canvas/how-it-works.html")
}

func Meta(r *web.Request) *web.Response {
	hostname, _ := os.Hostname()

	return web.JSON(map[string]any{
		"adapter":   "go",
		"framework": "Laravel for Go " + laravel.Version,
		"runtime":   "Go " + runtime.Version()[2:],
		"instance":  hostname,
		"region":    env("CANVAS_REGION", "local"),
		"links": map[string]string{
			"php":  env("CANVAS_PHP_URL", "#"),
			"rust": env("CANVAS_RUST_URL", "#"),
			"go":   env("CANVAS_GO_URL", "/"),
		},
		"ai":     map[string]any{"enabled": gatewayKey() != "", "models": Models},
		"reverb": reverb(config.From(r)),
	})
}

func Index(r *web.Request) *web.Response {
	cutoff := nowMs() - strokeTTLMs
	client := redis.From(r)
	client.Do(r, "ZREMRANGEBYSCORE", strokesKey, "-inf", cutoff)

	members, err := client.Do(r, "ZRANGEBYSCORE", strokesKey, cutoff, "+inf").StringSlice()
	if err != nil {
		return web.Fail(err)
	}

	strokes := make([]json.RawMessage, 0, len(members))
	for _, member := range members {
		strokes = append(strokes, json.RawMessage(member))
	}

	return web.JSON(map[string]any{"strokes": strokes})
}

func Store(r *web.Request) *web.Response {
	stroke, err := r.JSON[Stroke]()
	if err != nil {
		return web.Fail(err)
	}
	if message := invalidStroke(stroke); message != "" {
		return web.JSON(map[string]string{"message": message}).WithStatus(http.StatusUnprocessableEntity)
	}

	now := time.Now().UTC()
	stroke.ID = uuid.NewString()
	stroke.Adapter = "go"
	stroke.CreatedAt = now.Format("2006-01-02T15:04:05.000Z")

	encoded, err := json.Marshal(stroke)
	if err != nil {
		return web.Fail(err)
	}

	client := redis.From(r)
	if err := client.Do(r, "ZADD", strokesKey, now.UnixMilli(), string(encoded)).Err(); err != nil {
		return web.Fail(err)
	}
	client.Do(r, "ZREMRANGEBYSCORE", strokesKey, "-inf", now.UnixMilli()-strokeTTLMs)

	publish(r, "stroke.created", stroke)

	return web.Created(map[string]any{"stroke": stroke})
}

func Clear(r *web.Request) *web.Response {
	cursor, err := r.JSON[Cursor]()
	if err != nil {
		return web.Fail(err)
	}
	if cursor.ClientID == "" || len(cursor.ClientID) > 64 {
		return web.JSON(map[string]string{"message": "The client id is invalid."}).WithStatus(http.StatusUnprocessableEntity)
	}

	if err := redis.From(r).Do(r, "DEL", strokesKey).Err(); err != nil {
		return web.Fail(err)
	}

	publish(r, "canvas.cleared", map[string]string{"clientId": cursor.ClientID, "adapter": "go"})

	return web.JSON(map[string]any{}).WithStatus(http.StatusAccepted)
}

func StoreCursor(r *web.Request) *web.Response {
	cursor, err := r.JSON[Cursor]()
	if err != nil {
		return web.Fail(err)
	}
	if cursor.ClientID == "" || len(cursor.ClientID) > 64 || !inRange(cursor.X) || !inRange(cursor.Y) {
		return web.JSON(map[string]string{"message": "The cursor is invalid."}).WithStatus(http.StatusUnprocessableEntity)
	}
	cursor.Adapter = "go"

	publish(r, "cursor.moved", cursor)

	return web.JSON(map[string]any{}).WithStatus(http.StatusAccepted)
}

func ServedBy(r *web.Request, next web.Next) *web.Response {
	return next(r).WithHeader("X-Served-By", "go")
}

// A Reverb hiccup should not fail the request; the stroke is already saved.
func publish(r *web.Request, name string, payload any) {
	if err := broadcast.SendNow(r, broadcast.Public(channel), name, payload); err != nil {
		laravel.Report(r, err)
	}
}

func invalidStroke(s Stroke) string {
	switch {
	case s.ClientID == "" || len(s.ClientID) > 64:
		return "The client id is invalid."
	case !brushes[s.Brush]:
		return "The selected brush is invalid."
	case !colorPattern.MatchString(s.Color):
		return "The color field format is invalid."
	case s.Width < 1 || s.Width > 64:
		return "The width must be between 1 and 64."
	case len(s.Points) < 1 || len(s.Points) > 400:
		return "The points field must have between 1 and 400 items."
	}
	for _, p := range s.Points {
		if p[0] < 0 || p[0] > 2000 || p[1] < 0 || p[1] > 2000 {
			return "The points must be between 0 and 2000."
		}
	}

	return ""
}

func inRange(v *int) bool {
	return v == nil || (*v >= 0 && *v <= 2000)
}

func reverb(cfg *config.Config) any {
	conn, ok := cfg.Broadcasting.Connections[cfg.Broadcasting.Connection]
	if !ok || conn.Driver != "reverb" || conn.Key == "" {
		return nil
	}
	u, err := url.Parse(conn.URL)
	if err != nil {
		return nil
	}
	port, _ := strconv.Atoi(u.Port())

	return map[string]any{
		"key":     conn.Key,
		"host":    u.Hostname(),
		"port":    port,
		"scheme":  u.Scheme,
		"channel": channel,
	}
}

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}

	return fallback
}

func nowMs() int64 {
	return time.Now().UnixMilli()
}
