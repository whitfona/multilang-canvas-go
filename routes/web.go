package routes

import (
	"net/http"

	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/handlers/canvas"
)

// The canvas page is static, so it needs no session.
func Bare(route *routing.Router, cfg *config.Config) {
	route.Get("/", canvas.Page)
	route.Get("/how-it-works", canvas.HowItWorks)
}

func Web(route *routing.Router, cfg *config.Config) {
	route.Fallback(func(*web.Request) *web.Response {
		return web.Abort(http.StatusNotFound)
	})
}
