NPM ?= npm

.PHONY: install dev build preview

install:
	$(NPM) ci

dev:
	$(NPM) run dev

build:
	$(NPM) run build

preview:
	$(NPM) run preview
