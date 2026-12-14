package homelab

import "list"

#Image: {
	source: string & =~"^[A-Za-z0-9][A-Za-z0-9._:/-]*(@sha256:[0-9a-f]{64}|:sha-[0-9a-f]{7,40})$"
	target: string & =~"^[A-Za-z0-9][A-Za-z0-9._:/-]*:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$" & !~":latest$"
}

#Env: [=~"^[A-Z][A-Z0-9_]*$"]: string

#ServiceName: string & =~"^[a-z0-9][a-z0-9_-]*$"

#NetworkName: "edge" | "backend"

#HostID: string & =~"^[a-z][a-z0-9]*(-[a-z0-9]+)*$" & =~"^.{1,32}$"

#Lifecycle: "pending" | "active" | "retiring"

#BootstrapProfile: "existing" | "debian" | "ubuntu"

#ImageDelivery: "ssh" | "direct"

#ImageProxy: string & =~"^[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?$"

#HostMetadata: {
	name:           string & !=""
	lifecycle:      *"active" | #Lifecycle
	bootstrap:      *"existing" | #BootstrapProfile
	architecture:   "amd64"
	privilege:      *"direct" | "sudo"
	credentials:    *"legacy" | "managed"
	imageDelivery:  *"ssh" | #ImageDelivery
	imageProxy?:    #ImageProxy
	minimumFreeKiB: *0 | (int & >=0)
	if imageProxy != _|_ {
		imageDelivery: "direct"
	}
}

#PortNumber: int & >=1 & <=65535

#PortBinding: {
	target:    #PortNumber
	published: #PortNumber
	protocol:  *"tcp" | "udp"
	exposure:  *"loopback" | "public"
}

#Duration: string & =~"^[1-9][0-9]*(ms|s|m|h)$"

#MemoryLimit: string & =~"^[1-9][0-9]*[kmg]$"

#RestartPolicy: "always" | "unless-stopped"

#DependencyCondition: "service_started" | "service_healthy" | "service_completed_successfully"

#Dependency: {
	condition: #DependencyCondition
}

#Healthcheck: {
	test: (["CMD", string, ...string] | ["CMD-SHELL", string])
	interval:      #Duration
	timeout:       #Duration
	retries:       int & >=1
	start_period?: #Duration
}

#EnvFile: {
	path:     string & =~"^/srv/homelab/env/[A-Za-z0-9._-]+\\.env$"
	required: false
	format?:  "raw"
}

#Capability: "NET_ADMIN" | "NET_RAW"

#NetworkMode: "host" | "none"

#Logging: {
	driver: "json-file"
	options: {
		"max-size": (*"10m" | string) & =~"^[1-9][0-9]*[kmg]$"
		"max-file": (*"3" | string) & =~"^[1-9][0-9]*$"
	}
}

#ComposeService: {
	// Generated centrally; declaring these fields here keeps the final object closed.
	image?:       string & !=""
	restart?:     #RestartPolicy
	pull_policy?: "never"
	logging:      #Logging
	init?:        bool
	user?:        string & =~"^[0-9]+:[0-9]+$"
	group_add?: [...(string & =~"^[0-9]+$")] & [_, ...]
	cap_drop?: [..."ALL"] & [_, ...]
	security_opt?: [..."no-new-privileges:true"] & [_, ...]
	pids_limit?: int & >=1

	hostname?:     string & !=""
	network_mode?: #NetworkMode
	cap_add?: [...#Capability] & [_, ...]
	devices?: [...string] & [_, ...]
	env_file?: [...#EnvFile] & [_, ...]
	environment?: #Env
	command?: string | [...string]
	entrypoint?: string | [...string]
	depends_on?: [=~"^[a-z0-9][a-z0-9_-]*$"]: #Dependency
	healthcheck?: #Healthcheck
	ports?: [...string] & [_, ...]
	volumes?: [...string] & [_, ...]
	networks?: [...#NetworkName] & [_, ...]
	mem_limit?: #MemoryLimit
	read_only?: bool
	tmpfs?: [...string] & [_, ...]
}

#Network: {
	internal?: bool
}

#Volume: {
	external?: bool
	name?:     string & !=""
}

#ComposeTopLevel: {
	volumes?: [=~"^[a-z0-9][a-z0-9_-]*$"]: #Volume
}

#Endpoint: {
	service: #ServiceName
	port:    #PortNumber
}

#Route: {
	path:     string & =~"^/"
	upstream: #Endpoint
}

#Site: {
	kind:     "respond"
	response: string & =~"^[a-zA-Z0-9 ._-]+$"
} | {
	kind:     "proxy"
	upstream: #Endpoint
} | {
	kind: "routes"
	routes: [...#Route] & [_, ...]
	fallbackStatus: *404 | (int & >=400 & <=599)
}

#Caddy: {
	email:               string & =~"^[^@ ]+@[^@ ]+$"
	trustPrivateProxies: *false | bool
	accessLog:           *true | bool
	sites: [=~"^[A-Za-z0-9.-]+$"]: #Site
}

#MountAccess: "ro" | "rw"
#Mount: {
	kind:   "bind"
	path:   string & =~"^/[^:]+$"
	target: string & =~"^/[^:]+$"
	access: *"rw" | #MountAccess
	uid?:   int & >=0
	gid?:   int & >=0
	mode?:  string & =~"^0?[0-7]{3,4}$"
} | {
	kind:   "volume"
	name:   #ServiceName
	target: string & =~"^/[^:]+$"
	access: *"rw" | #MountAccess
}

#Service: {
	image:   #Image
	compose: #ComposeService
	ports?: [...#PortBinding] & [_, ...]
	mounts?: [...#Mount] & [_, ...]
	database: *false | bool
	env?:     #Env
	initialEnv?: [=~"^[A-Z][A-Z0-9_]{0,127}$"]: string & =~"^-----BEGIN AGE ENCRYPTED FILE-----"
	if initialEnv != _|_ {
		env: {for key, _ in initialEnv {"\(key)": *"" | string}}
	}
	if database {
		env: {
			DB_NAME:      string & !=""
			DB_USER:      string & !=""
			DB_PASSWORD:  string
			DATABASE_URL: string & !=""
		}
	}
}

#Host: {
	metadata: #HostMetadata
	restart:  #RestartPolicy
	services: [=~"^[a-z0-9][a-z0-9_-]*$"]: #Service
	extraImages: *{} | {[=~"^[a-z0-9][a-z0-9_-]*$"]: #Image}
	networks: {
		"edge":    #Network
		"backend": #Network
	}
	topLevel: *{} | #ComposeTopLevel
	caddy:   #Caddy
	hostEnv: #Env

	_serviceRefs: {
		for domain, site in caddy.sites {
			if site.kind == "proxy" {
				"proxy:\(domain)": true & list.Contains(services[site.upstream.service].compose.networks, "edge")
			}
			if site.kind == "routes" {
				for index, route in site.routes {
					"route:\(domain):\(index)": true & list.Contains(services[route.upstream.service].compose.networks, "edge")
				}
			}
		}
	}
	_mountRefs: {
		for name, service in services if service.mounts != _|_ {
			for index, mount in service.mounts if mount.kind == "volume" {
				"\(name):\(index)": topLevel.volumes[mount.name]
			}
		}
	}
	_networkRefs: {
		for serviceName, service in services if service.compose.networks != _|_ {
			for _, networkName in service.compose.networks {
				"\(serviceName):\(networkName)": networks[networkName]
			}
		}
	}
	_dependencyRefs: {
		for serviceName, service in services if service.compose.depends_on != _|_ {
			for dependencyName, _ in service.compose.depends_on {
				"\(serviceName):\(dependencyName)": services[dependencyName]
			}
		}
	}
}

hosts: close({[#HostID]: #Host})
