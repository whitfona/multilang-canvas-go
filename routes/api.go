package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/canvas"
)

func API(route *routing.Router, cfg *config.Config) {
	route.Get("/meta", canvas.Meta)
	route.Get("/strokes", canvas.Index)
	route.Post("/strokes", canvas.Store)
	route.Delete("/strokes", canvas.Clear)
	route.Post("/cursors", canvas.StoreCursor)
	route.Post("/guesses", canvas.StoreGuess)
}
