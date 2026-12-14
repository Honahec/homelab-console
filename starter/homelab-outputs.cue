package homelab

import (
	"encoding/yaml"
	"strings"
)

_activeHostChecks: {
	for id, host in hosts if host.metadata.lifecycle == "active" {
		"\(id)": true & (len(host.services) > 0)
	}
}

inventory: {
	for id, host in hosts {
		"\(id)": host.metadata
	}
}

outputs: {
	for hostName, host in hosts if len(host.services) > 0 {
		"\(hostName)": {
			compose: yaml.Marshal({
				name: "homelab-\(hostName)"
				services: {
					for serviceName, service in host.services {
						"\(serviceName)": service.compose & {
							image:       service.image.target
							restart:     host.restart
							pull_policy: "never"
							if service.ports != _|_ {
								ports: [for binding in service.ports {
									let address = {
										prefix: *"" | string
										if binding.exposure == "loopback" {
											prefix: "127.0.0.1:"
										}
									}
									let transport = {
										suffix: *"" | string
										if binding.protocol == "udp" {
											suffix: "/udp"
										}
									}
									"\(address.prefix)\(binding.published):\(binding.target)\(transport.suffix)"
								}]
							}
							if service.mounts != _|_ {
								volumes: [for mount in service.mounts {
									let source = {
										if mount.kind == "bind" {value: mount.path}
										if mount.kind == "volume" {value: mount.name}
									}
									let access = {
										suffix: *"" | string
										if mount.access == "ro" {suffix: ":ro"}
									}
									"\(source.value):\(mount.target)\(access.suffix)"
								}]
							}
						}
					}
				}
				networks: host.networks
				if host.topLevel.volumes != _|_ {
					volumes: host.topLevel.volumes
				}
			})
			images: strings.Join([
				for _, service in host.services {
					"\(service.image.source)|\(service.image.target)"
				},
				for _, image in host.extraImages {
					"\(image.source)|\(image.target)"
				},
			], "\n")
			databases: strings.Join([
				for serviceName, service in host.services if service.database {
					serviceName
				},
			], "\n")
			caddy: {
				email:               host.caddy.email
				accessLog:           host.caddy.accessLog
				trustPrivateProxies: host.caddy.trustPrivateProxies
				staticSites: {for domain, site in host.caddy.sites if site.kind == "respond" {"\(domain)": site.response}}
				proxySites: {for domain, site in host.caddy.sites if site.kind == "proxy" {"\(domain)": site.upstream}}
				routeSites: {for domain, site in host.caddy.sites if site.kind == "routes" {
					"\(domain)": {routes: site.routes, fallbackStatus: site.fallbackStatus}
				}}
			}
			hostEnv: host.hostEnv
			envFiles: {
				"\(hostName)": {
					keys: [for name, _ in host.hostEnv {name}]
					raw: false
				}
				for app, service in host.services if app != hostName && service.compose.env_file != _|_ {
					for _, envFile in service.compose.env_file if envFile.path == "/srv/homelab/env/\(app).env" {
						"\(app)": {
							if service.env != _|_ {
								keys: [for name, _ in service.env {name}]
							}
							if service.env == _|_ {
								keys: []
							}
							raw: envFile.format != _|_
							if service.initialEnv != _|_ {initial: service.initialEnv}
						}
					}
				}
			}
			envExamples: {
				for serviceName, service in host.services if service.env != _|_ {
					"\(serviceName)": service.env
				}
			}
			bindMounts: [
				for _, service in host.services if service.mounts != _|_ {
					for _, mount in service.mounts if mount.kind == "bind" && (mount.uid != _|_ || mount.gid != _|_ || mount.mode != _|_) {
						path: mount.path
						if mount.uid != _|_ {uid: mount.uid}
						if mount.gid != _|_ {gid: mount.gid}
						if mount.mode != _|_ {mode: mount.mode}
					}
				},
			]
		}
	}
}
