# Homelab

Manage the inventory in the Homelab console. Adding the first server opens a pull
request for its pending configuration. Merge the change to register the server.
The deploy workflow selects active hosts on main. Host credentials belong in
the production environment, and application values belong on each server.

Edit host inventory, services, networks and sites in `config/<host>.cue`.
Homelab Console opens separate Starter PRs for the schema, output rules,
workflows, CLI and deployment scripts. Review and merge those updates here.
