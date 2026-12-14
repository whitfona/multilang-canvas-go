package feature_test

import (
	"net/http"
	"testing"

	"app/tests"
)

func TestTheCanvasPageIsServedByGo(t *testing.T) {
	client := tests.New(t)

	client.Get("/").AssertOK().AssertSee("Laravel Cloud Canvas").AssertHeader("X-Served-By", "go")
}

func TestMetaIdentifiesTheGoBackend(t *testing.T) {
	client := tests.New(t)

	client.GetJSON("/api/meta").AssertOK().AssertJSON(map[string]any{"adapter": "go"})
}

func TestAnUnknownBrushIsRejected(t *testing.T) {
	client := tests.New(t)

	client.PostJSON("/api/strokes", map[string]any{
		"clientId": "c1",
		"brush":    "laser",
		"color":    "#00add8",
		"width":    8,
		"points":   [][2]int{{10, 10}},
	}).AssertStatus(http.StatusUnprocessableEntity)
}

func TestAModelOutsideTheAllowedListIsRejected(t *testing.T) {
	client := tests.New(t)

	client.PostJSON("/api/guesses", map[string]any{
		"clientId": "c1",
		"model":    "claude-opus-5-5",
		"image":    "data:image/png;base64,iVBORw0KGgo=",
	}).AssertStatus(http.StatusUnprocessableEntity)
}

func TestClearingTheCanvasRemovesEveryStroke(t *testing.T) {
	client := tests.New(t)

	client.PostJSON("/api/strokes", map[string]any{
		"clientId": "c1", "brush": "round", "color": "#00add8", "width": 8, "points": [][2]int{{10, 10}},
	}).AssertStatus(http.StatusCreated)
	client.GetJSON("/api/strokes").AssertJSONCount("strokes", 1)

	client.DeleteJSON("/api/strokes", map[string]any{"clientId": "c2"}).AssertStatus(http.StatusAccepted)

	client.GetJSON("/api/strokes").AssertJSONCount("strokes", 0)
}
