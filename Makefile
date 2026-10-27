UUID = glazewm@erickwinz.github.io
INSTALL_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas install test check clean

all: schemas

schemas:
	glib-compile-schemas extension/schemas/

install: schemas
	mkdir -p $(INSTALL_DIR)
	cp -r extension/* $(INSTALL_DIR)/
	glib-compile-schemas $(INSTALL_DIR)/schemas/

test: schemas
	node --test tests/*.js

check:
	node --check extension/extension.js extension/src/*.js

clean:
	rm -f extension/schemas/gschemas.compiled
