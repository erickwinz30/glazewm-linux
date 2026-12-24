UUID = glazewm@erickwinz.github.io
INSTALL_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas install test test-shell check clean

all: schemas

schemas:
	glib-compile-schemas extension/schemas/

install: schemas
	mkdir -p $(INSTALL_DIR)
	cp -r extension/* $(INSTALL_DIR)/
	glib-compile-schemas $(INSTALL_DIR)/schemas/
	mkdir -p $(HOME)/.local/share/glib-2.0/schemas
	cp extension/schemas/*.xml $(HOME)/.local/share/glib-2.0/schemas/
	glib-compile-schemas $(HOME)/.local/share/glib-2.0/schemas/

test: schemas
	node --test tests/*.js

# Real windows in an isolated, headless GNOME Shell. See tests/shell/run.sh.
test-shell: schemas
	tests/shell/run.sh

# Syntax plus GNOME API types, for every extension file.
check: node_modules
	npx tsc

node_modules: package-lock.json
	npm ci --ignore-scripts --no-audit --no-fund
	touch node_modules

clean:
	rm -f extension/schemas/gschemas.compiled
