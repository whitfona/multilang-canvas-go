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
